import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const args = ["--test"];
if (process.env.TEST_PUBLIC_SITE_PATTERN) {
  args.push("--test-name-pattern", process.env.TEST_PUBLIC_SITE_PATTERN);
}
args.push(join(root, "tests", "public-site.http.test.mjs"));
const result = spawnSync(process.execPath, args, {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, TEST_PUBLIC_SITE_SUITE: "1" },
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
