import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseArgs, parseEnv } from "node:util";

const compose = ["compose", "-f", "compose.yaml", "--env-file", ".env", "-p", "lawson-website-dev"];

function localDatabaseUrl() {
  const hint = "请检查 .env 及终端中的 DATABASE_URL，并运行 pnpm db:up 启动本地数据库。";
  try {
    const { DATABASE_URL: configuredUrl } = parseEnv(readFileSync(".env", "utf8"));
    const inheritedUrl = process.env.DATABASE_URL;
    if (inheritedUrl !== undefined && inheritedUrl !== configuredUrl) throw new Error();

    const url = new URL(configuredUrl);
    if (
      !["postgresql:", "postgres:"].includes(url.protocol) ||
      !["localhost", "127.0.0.1"].includes(url.hostname) ||
      url.hash ||
      [...url.searchParams].some(([name, value]) => name !== "schema" || value !== "public")
    ) throw new Error();

    const docker = (...args) => execFileSync("docker", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    const endpoint = docker(...compose, "port", "postgres", "5432");
    const [user, database] = docker(...compose, "exec", "-T", "postgres", "printenv", "POSTGRES_USER", "POSTGRES_DB").split("\n");
    if (
      endpoint !== `127.0.0.1:${url.port || "5432"}` ||
      decodeURIComponent(url.username) !== user ||
      decodeURIComponent(url.pathname.slice(1)) !== database
    ) throw new Error();
    url.hostname = "127.0.0.1";
    return url.href;
  } catch {
    throw new Error(`数据库目标与本地 Compose 不匹配，已停止。${hint}`);
  }
}

const [operation, ...args] = process.argv.slice(2);
try {
  const connectionString = localDatabaseUrl();
  if (operation === "migrate" || operation === "studio") {
    const options = operation === "migrate"
      ? { name: { type: "string", short: "n" }, "create-only": { type: "boolean" } }
      : { port: { type: "string", short: "p" }, browser: { type: "string", short: "b" } };
    parseArgs({ args, options: { ...options, help: { type: "boolean", short: "h" } } });
    const command = operation === "migrate" ? ["migrate", "dev"] : ["studio"];
    execFileSync("pnpm", ["exec", "prisma", ...command, ...args], {
      env: { ...process.env, DATABASE_URL: connectionString },
      stdio: "inherit",
    });
  } else if (operation === "seed-demo" && args.length === 0) {
    const { seedDemoDatabase } = await import("../prisma/seed.ts");
    await seedDemoDatabase(connectionString);
  } else {
    throw new Error("未知的本地数据库操作。");
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
