import { execFile, spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);

const checkoutRevision = async (env) => {
  const { stdout } = await exec("git", ["rev-parse", "HEAD"], { env });
  return stdout.trim();
};

export const resolveDeploymentProvider = (value) => {
  const provider = (value || "cloudflare").toLowerCase();
  if (provider === "cloudflare" || provider === "spacefast") return provider;
  throw new Error("SITE_DEPLOY_PROVIDER must be cloudflare or spacefast.");
};

export const prepareSpacefastOutput = async (directory) => {
  const headersFile = join(directory, "_headers");
  const headers = await readFile(headersFile, "utf8");
  // Spacefast sets text/markdown natively and rejects the Pages suffix wildcard.
  await writeFile(
    headersFile,
    headers.replace(/^\/\*\.md\r?\n(?:[ \t][^\r\n]*\r?\n)+/m, ""),
  );
};

const run = (command, args, env) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with ${signal ?? code}`));
    });
  });

export const createSpacefastDeploymentPort = ({
  env = process.env,
  execute = run,
  prepareOutput = prepareSpacefastOutput,
  readRevision = checkoutRevision,
} = {}) => ({
  request: async () => {
    const {
      PATH,
      HOME,
      FATHOM_SITE_ID,
      GITHUB_REPOSITORY,
      SPACEFAST_INSTALL_OUTCOME,
      SPACEFAST_SPACE,
      SPACEFAST_TOKEN,
    } = env;
    if (
      SPACEFAST_INSTALL_OUTCOME !== undefined &&
      SPACEFAST_INSTALL_OUTCOME !== "success"
    ) {
      throw new Error(
        "The pinned Spacefast CLI is unavailable; deployment was skipped.",
      );
    }
    if (!SPACEFAST_SPACE || !SPACEFAST_TOKEN) {
      throw new Error(
        "Spacefast deploy requires SPACEFAST_SPACE and SPACEFAST_TOKEN.",
      );
    }

    const revision = GITHUB_REPOSITORY
      ? await readRevision({ PATH, HOME })
      : null;
    const output = "./dist";
    await execute("pnpm", ["run", "build"], {
      PATH,
      HOME,
      CI: "true",
      SITE_DEPLOY_PROVIDER: "spacefast",
      ...(FATHOM_SITE_ID ? { FATHOM_SITE_ID } : {}),
    });
    await prepareOutput(output);
    const args = [
      "publish",
      output,
      "--space",
      SPACEFAST_SPACE,
      "--prebuilt",
      "--target",
      "production",
      "--spa",
      "false",
      "--no-open",
      "--non-interactive",
    ];
    if (revision) {
      args.push(
        "--git-repository",
        GITHUB_REPOSITORY,
        "--git-commit",
        revision,
        "--git-branch",
        "main",
      );
    }
    await execute("sf", args, { PATH, HOME, SPACEFAST_TOKEN });
  },
});

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  createSpacefastDeploymentPort()
    .request()
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
