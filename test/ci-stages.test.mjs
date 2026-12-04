import assert from "node:assert/strict";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { parse } from "yaml";

import { requiresSiteBuild } from "../scripts/plan-ci-build.mjs";

const repositoryRoot = path.resolve(import.meta.dirname, "..");

const run = (command, args) =>
  spawnSync(command, args, {
    cwd: repositoryRoot,
    encoding: "utf8",
  });

test("CI always runs general checks and verifies the output of one production build", () => {
  const workflow = parse(
    readFileSync(path.join(repositoryRoot, ".github/workflows/ci.yml"), "utf8"),
  );
  const steps = workflow.jobs.verify.steps;
  const step = (command) => steps.find(({ run }) => run === command);
  const install = step("pnpm install --frozen-lockfile");
  const restore = steps.find(({ id }) => id === "image_cache");
  const plan = step("node scripts/plan-ci-build.mjs");
  const builds = steps.filter(({ run }) => run === "pnpm run build");
  const rendered = step("pnpm run test:rendered");
  assert.equal(steps[0].with["fetch-depth"], 2);
  assert.equal(
    plan.env.PR_BASE_SHA,
    "${{ github.event.pull_request.base.sha }}",
  );
  assert.equal(builds.length, 1);
  for (const command of [
    "pnpm test",
    "pnpm run format:check",
    "pnpm run check:links",
  ]) {
    assert.ok(step(command));
    assert.equal(step(command).if, undefined);
  }
  assert.equal(builds[0].if, "steps.build_plan.outputs.required != 'false'");
  assert.equal(rendered.if, builds[0].if);
  const ordered = [plan, install, restore, builds[0], rendered].map((item) =>
    steps.indexOf(item),
  );
  assert.ok(
    ordered.every(
      (index, i) => index >= 0 && (i === 0 || ordered[i - 1] < index),
    ),
  );
});

const base = "a".repeat(40);
const head = "b".repeat(40);
const source = "c".repeat(40);
const pullRequest = { event: "pull_request", base };
const gitFor =
  (files, parents = `${head} ${base} ${source}`) =>
  (args) => {
    if (args[0] === "rev-list") return `${parents}\n`;
    assert.deepEqual(args, [
      "diff",
      "--name-only",
      "--no-renames",
      "-z",
      base,
      "HEAD",
      "--",
    ]);
    return [...files, ""].join("\0");
  };

test("only known documentation and test-case changes skip the PR site build", () => {
  assert.equal(
    requiresSiteBuild(
      pullRequest,
      gitFor(["README.md", "docs/guide.md", "test/example.test.mjs"]),
    ),
    false,
  );
  for (const file of [
    "src/pages/index.astro",
    "pnpm-lock.yaml",
    "astro.config.mjs",
    "scripts/check-rendered-site.mjs",
    ".github/workflows/ci.yml",
    "new-file.md",
    "test/fixtures/image.jpg",
  ]) {
    assert.equal(
      requiresSiteBuild(pullRequest, gitFor(["README.md", file])),
      true,
      file,
    );
  }
  assert.equal(requiresSiteBuild(pullRequest, gitFor([])), true);
});

test("pushes and mismatched or unavailable PR diffs always build", () => {
  const docs = ["README.md"];
  assert.equal(requiresSiteBuild({ event: "push", base }, gitFor(docs)), true);
  assert.equal(
    requiresSiteBuild({ event: "pull_request" }, gitFor(docs)),
    true,
  );
  assert.equal(
    requiresSiteBuild(pullRequest, gitFor(docs, `${head} ${source}`)),
    true,
  );
  assert.equal(
    requiresSiteBuild(pullRequest, gitFor(docs, `${head} ${source} ${base}`)),
    true,
  );
  assert.equal(
    requiresSiteBuild(pullRequest, () => {
      throw new Error("missing revision");
    }),
    true,
  );
});

test("format verification rejects an unformatted fixture", (testContext) => {
  const temporaryDirectory = mkdtempSync(
    path.join(tmpdir(), "format-fixture-"),
  );
  testContext.after(() => rmSync(temporaryDirectory, { recursive: true }));
  const ignorePath = path.join(temporaryDirectory, ".prettierignore");
  writeFileSync(ignorePath, "");

  const result = run("pnpm", [
    "exec",
    "prettier",
    "--check",
    "--ignore-path",
    ignorePath,
    "--parser",
    "babel",
    "test/fixtures/formatting/unformatted.fixture",
  ]);

  assert.notEqual(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout + result.stderr, /unformatted\.fixture/);
});

test("content verification rejects a missing local asset", () => {
  const result = run("node", [
    "scripts/check-links.mjs",
    "--essays-dir",
    "test/fixtures/content/essays",
  ]);

  assert.notEqual(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /missing-cover\.jpg/);
});

test("production build rejects an invalid Astro fixture", (testContext) => {
  const temporaryDirectory = mkdtempSync(path.join(tmpdir(), "build-fixture-"));
  testContext.after(() => rmSync(temporaryDirectory, { recursive: true }));
  cpSync("test/fixtures/build", temporaryDirectory, {
    recursive: true,
  });

  const result = run("pnpm", [
    "exec",
    "astro",
    "build",
    "--root",
    temporaryDirectory,
  ]);

  assert.notEqual(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout + result.stderr, /does-not-exist/);
});
