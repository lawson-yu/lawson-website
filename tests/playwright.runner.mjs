import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const playwrightEntry = join(root, "node_modules", "@playwright", "test", "cli.js");
const rawArgs = process.argv.slice(2);
// 剥离 pnpm 透传的 `--`，确保 `--grep` 等标志能被 Playwright CLI 正常解析。
const args = rawArgs[0] === "--" ? rawArgs.slice(1) : rawArgs;

const result = spawnSync(process.execPath, [playwrightEntry, "test", ...args], {
  cwd: root,
  stdio: "inherit",
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
