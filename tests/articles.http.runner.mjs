import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const nextCommand = process.env.TEST_NEXT_COMMAND ?? (existsSync(join(root, ".next", "BUILD_ID")) ? "start" : "dev");
execFileSync(process.execPath, ["--test", join(root, "tests", "database.integration.mjs")], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, TEST_NEXT_COMMAND: nextCommand, TEST_ARTICLES_HTTP_ONLY: "1" },
});
