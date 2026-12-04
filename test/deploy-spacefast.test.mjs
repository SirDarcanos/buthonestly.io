import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  createSpacefastDeploymentPort,
  prepareSpacefastOutput,
  resolveDeploymentProvider,
} from "../scripts/deploy-spacefast.mjs";

const env = {
  PATH: "/bin",
  HOME: "/tmp",
  FATHOM_SITE_ID: "test-site",
  GITHUB_REPOSITORY: "owner/repo",
  SPACEFAST_SPACE: "spc_test",
  SPACEFAST_TOKEN: "test-token",
  KIT_API_KEY: "test-kit-key",
  CF_DEPLOY_HOOK_URL: "test-hook",
};

test("builds first and gives each command only the credentials it needs", async () => {
  const commands = [];
  const deployment = createSpacefastDeploymentPort({
    env,
    execute: async (...command) => commands.push(command),
    prepareOutput: async (directory) => commands.push(["prepare", directory]),
    readRevision: async (gitEnv) => {
      commands.push(["revision", gitEnv]);
      return "test-revision";
    },
  });

  await deployment.request();
  assert.deepEqual(commands, [
    ["revision", { PATH: env.PATH, HOME: env.HOME }],
    [
      "pnpm",
      ["run", "build"],
      {
        PATH: env.PATH,
        HOME: env.HOME,
        CI: "true",
        SITE_DEPLOY_PROVIDER: "spacefast",
        FATHOM_SITE_ID: env.FATHOM_SITE_ID,
      },
    ],
    ["prepare", "./dist"],
    [
      "sf",
      [
        "publish",
        "./dist",
        "--space",
        env.SPACEFAST_SPACE,
        "--prebuilt",
        "--target",
        "production",
        "--spa",
        "false",
        "--no-open",
        "--non-interactive",
        "--git-repository",
        env.GITHUB_REPOSITORY,
        "--git-commit",
        "test-revision",
        "--git-branch",
        "main",
      ],
      { PATH: env.PATH, HOME: env.HOME, SPACEFAST_TOKEN: env.SPACEFAST_TOKEN },
    ],
  ]);
});

test("drops the unsupported Markdown override without changing other headers or redirects", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "spacefast-output-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const headersFile = join(directory, "_headers");
  const redirectsFile = join(directory, "_redirects");
  const global = "/*\n  X-Content-Type-Options: nosniff\n\n";
  const caching =
    "/_astro/*\n  Cache-Control: public, max-age=31536000, immutable\n";
  const redirects = "/old /new/ 301\n";
  await writeFile(
    headersFile,
    `${global}/*.md\n  Content-Type: text/markdown; charset=utf-8\n\n${caching}`,
  );
  await writeFile(redirectsFile, redirects);

  await prepareSpacefastOutput(directory);
  assert.equal(await readFile(headersFile, "utf8"), `${global}\n${caching}`);
  assert.equal(await readFile(redirectsFile, "utf8"), redirects);
});

test("does not upload stale output when the build fails", async () => {
  const commands = [];
  const deployment = createSpacefastDeploymentPort({
    env,
    readRevision: async () => "test-revision",
    execute: async (command) => {
      commands.push(command);
      throw new Error("build failed");
    },
  });
  await assert.rejects(deployment.request(), /build failed/);
  assert.deepEqual(commands, ["pnpm"]);
});

test("defaults to Pages and accepts the Actions case-insensitive provider selector", () => {
  assert.equal(resolveDeploymentProvider(undefined), "cloudflare");
  assert.equal(resolveDeploymentProvider("Spacefast"), "spacefast");
  assert.throws(
    () => resolveDeploymentProvider("unknown"),
    /must be cloudflare or spacefast/,
  );
});

test("does not resolve, build, or upload when the pinned CLI did not install", async () => {
  for (const outcome of ["failure", "skipped", "cancelled", ""]) {
    const deployment = createSpacefastDeploymentPort({
      env: { ...env, SPACEFAST_INSTALL_OUTCOME: outcome },
      execute: async () => assert.fail("unexpected deploy command"),
      readRevision: async () => assert.fail("unexpected revision lookup"),
    });
    await assert.rejects(
      deployment.request(),
      /pinned Spacefast CLI is unavailable/,
    );
  }
});

test("fails before running any commands without an explicit Space and token", async () => {
  for (const name of ["SPACEFAST_SPACE", "SPACEFAST_TOKEN"]) {
    const deployment = createSpacefastDeploymentPort({
      env: { ...env, [name]: "" },
      execute: async () => assert.fail("unexpected deploy command"),
    });
    await assert.rejects(
      deployment.request(),
      /requires SPACEFAST_SPACE and SPACEFAST_TOKEN/,
    );
  }
});
