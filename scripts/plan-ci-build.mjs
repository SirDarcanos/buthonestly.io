import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDocs = new Set(["AGENTS.md", "CLAUDE.md", "README.md"]);
const isDocsOrTest = (file) =>
  rootDocs.has(file) ||
  /^docs\/.+\.md$/u.test(file) ||
  /^test\/.+\.test\.mjs$/u.test(file);

export function requiresSiteBuild(
  { event, base },
  git = (args) => execFileSync("git", args, { encoding: "utf8" }),
) {
  if (event !== "pull_request" || !/^[a-f0-9]{40}$/u.test(base ?? ""))
    return true;

  try {
    const [, firstParent, secondParent] = git([
      "rev-list",
      "--parents",
      "-1",
      "HEAD",
    ])
      .trim()
      .split(" ");
    if (firstParent !== base || !secondParent) return true;

    const paths = git([
      "diff",
      "--name-only",
      "--no-renames",
      "-z",
      base,
      "HEAD",
      "--",
    ])
      .split("\0")
      .filter(Boolean);
    return paths.length === 0 || !paths.every(isDocsOrTest);
  } catch (error) {
    console.warn(`Could not classify site changes; building: ${error.message}`);
    return true;
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const required = requiresSiteBuild({
    event: process.env.GITHUB_EVENT_NAME,
    base: process.env.PR_BASE_SHA,
  });
  appendFileSync(process.env.GITHUB_OUTPUT, `required=${required}\n`);
  console.log(
    required
      ? "Production build required."
      : "Only documentation or test files changed; skipping the production build.",
  );
}
