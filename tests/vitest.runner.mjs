import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const vitestEntry = join(root, "node_modules", "vitest", "vitest.mjs");
const rawArgs = process.argv.slice(2);
// pnpm 会把透传分隔符 `--` 一并传入脚本，需剥离后再交给 Vitest CLI 解析。
const args = rawArgs[0] === "--" ? rawArgs.slice(1) : rawArgs;

const valueOptions = new Set([
  "-c", "--config",
  "-r", "--root",
  "--dir",
  "-t", "--testNamePattern",
  "--project",
  "--reporter",
  "--outputFile",
  "--environment",
  "--pool",
  "--maxWorkers",
  "--minWorkers",
  "--shard",
  "--bail",
  "--retry",
  "--testTimeout",
  "--hookTimeout",
  "--mode",
  "--exclude",
]);

function hasExplicitTarget(cliArgs) {
  let expectsValue = false;
  for (const arg of cliArgs) {
    if (expectsValue) {
      expectsValue = false;
      continue;
    }
    if (arg === "--project" || arg.startsWith("--project=")) return true;
    if (arg.startsWith("-")) {
      if (!arg.includes("=") && valueOptions.has(arg)) expectsValue = true;
      continue;
    }
    return true;
  }
  return false;
}

// 未显式指定路径或 project 时仅跑单元测试，避免日常命令误触发重型数据库集成套件。
const vitestArgs = hasExplicitTarget(args)
  ? ["run", ...args]
  : ["run", "tests/unit", ...args];

const result = spawnSync(process.execPath, [vitestEntry, ...vitestArgs], {
  cwd: root,
  stdio: "inherit",
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
