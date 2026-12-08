import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { copyIsolatedNextProject, ISOLATED_NEXT_ENV, PRISMA_BIN, writeIsolatedNextTsconfig } from "./isolated-next-project.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const temporaryDirectory = mkdtempSync(join(tmpdir(), "lawson-ego-fixture-"));
const projectDirectory = join(temporaryDirectory, "app");
copyIsolatedNextProject(root, projectDirectory);
writeIsolatedNextTsconfig(root, projectDirectory);
const composeFile = join(temporaryDirectory, "compose.yaml");
const envFile = join(temporaryDirectory, ".env.test");
const composeProject = `lawson-ego-${randomUUID().slice(0, 8)}`;
const composeArgs = ["compose", "-p", composeProject, "-f", composeFile, "--env-file", envFile];
let server;
let serverExitPromise;
let cleanupPromise;

function run(command, args, options = {}) {
  return execFileSync(command, args, {
    cwd: root,
    encoding: "utf8",
    stdio: "pipe",
    ...options,
  });
}

async function reservePort() {
  const listener = createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  return port;
}

function stopServer(signal) {
  if (!server?.pid) return;
  try {
    process.kill(-server.pid, signal);
  } catch (error) {
    if (error.code === "ESRCH") return;
    if (error.code === "EPERM") {
      try {
        execFileSync("/bin/kill", ["-s", signal, `-${server.pid}`], { stdio: "ignore" });
      } catch (fallbackError) {
        if (fallbackError.status !== 1 && fallbackError.code !== "ESRCH") {
          console.error(`停止 Next.js 进程组失败：${fallbackError.message}`);
        }
      }
      return;
    }
    throw error;
  }
}

async function cleanup() {
  if (cleanupPromise) return cleanupPromise;
  cleanupPromise = (async () => {
    if (server?.pid) {
      const exited = server.exitCode === null ? serverExitPromise ?? once(server, "exit") : null;
      stopServer("SIGTERM");
      if (exited) await Promise.race([exited, delay(5_000)]);
      stopServer("SIGKILL");
    }
    try {
      run("docker", [...composeArgs, "down", "-v"], { timeout: 30_000 });
    } catch (error) {
      console.error(`清理 PostgreSQL 容器失败：${error.message}`);
      throw error;
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  })();
  return cleanupPromise;
}

process.once("SIGINT", () => {
  void cleanup().then(() => process.exit(process.exitCode ?? 0)).catch(() => process.exit(1));
});
process.once("SIGTERM", () => {
  void cleanup().then(() => process.exit(process.exitCode ?? 0)).catch(() => process.exit(1));
});

try {
  const postgresPort = await reservePort();
  const port = process.env.PORT ? Number(process.env.PORT) : await reservePort();
  writeFileSync(envFile, "");
  writeFileSync(composeFile, `services:\n  postgres:\n    image: postgres:18-alpine\n    environment:\n      POSTGRES_USER: test\n      POSTGRES_PASSWORD: test\n      POSTGRES_DB: test\n    ports:\n      - "127.0.0.1:${postgresPort}:5432"\n    healthcheck:\n      test: [CMD-SHELL, "pg_isready -U test -d test"]\n      interval: 1s\n      timeout: 1s\n      retries: 20\n`);
  run("docker", [...composeArgs, "up", "-d", "--wait", "postgres"], { timeout: 90_000 });
  const address = run("docker", [...composeArgs, "port", "postgres", "5432"]).trim();
  const databaseUrl = `postgresql://test:test@${address}/test`;
  const environment = {
    ...process.env,
    ...ISOLATED_NEXT_ENV,
    DATABASE_URL: databaseUrl,
    BETTER_AUTH_URL: "",
    BETTER_AUTH_SECRET: "",
    ADMIN_EMAILS: "",
  };
  run(PRISMA_BIN(root), ["migrate", "deploy"], { env: environment, timeout: 60_000 });
  const { seedDemoDatabase } = await import("../prisma/seed.ts");
  await seedDemoDatabase(databaseUrl);
  if (process.env.TEST_ANALYTICS_FIXTURE === "1") {
    const { PrismaClient } = await import("../src/generated/prisma/client.ts");
    const { PrismaPg } = await import("@prisma/adapter-pg");
    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
    try {
      await prisma.project.update({ where: { slug: "demo-field-notes" }, data: { url: "https://detail.example.test" } });
      await prisma.siteSetting.update({
        where: { id: 1 },
        data: {
          contactUrl: "https://contact.example.test",
          socialLinks: [
            { name: "GitHub", url: "https://github.example.test/lawson", icon: "github" },
            { name: "X", url: "https://x.example.test/lawson", icon: "x" },
          ],
        },
      });
    } finally {
      await prisma.$disconnect();
    }
  }
  const origin = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [
    join(root, "node_modules", "next", "dist", "bin", "next"),
    "dev", "--hostname", "127.0.0.1", "--port", String(port),
  ], {
    cwd: projectDirectory,
    detached: true,
    stdio: ["ignore", "inherit", "inherit"],
    env: environment,
  });
  let serverError;
  serverExitPromise = new Promise((resolve) => {
    server.once("exit", (code, signal) => resolve({ code, signal }));
    server.once("error", (error) => {
      serverError = error;
      resolve({ error });
    });
  });
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null || serverError) {
      throw new Error(serverError ? `Next.js 子进程启动失败：${serverError.message}` : "Next.js 在启动完成前退出。");
    }
    try {
      const response = await fetch(`${origin}/zh`);
      if (response.status === 200) break;
    } catch {}
    await delay(250);
  }
  if (Date.now() >= deadline) throw new Error("Next.js 启动超时。");
  console.log(`ego-browser fixture 已就绪：${origin}`);
  console.log("按 Ctrl-C 停止并清理临时 PostgreSQL 与 Next.js 资源。");
  const result = await serverExitPromise;
  if (!cleanupPromise) {
    process.exitCode = "error" in result || (result.code === 0 && !result.signal) ? 1 : result.code ?? 1;
    await cleanup();
  }
} catch (error) {
  console.error(`ego-browser fixture 启动失败：${error.message}`);
  await cleanup().catch(() => {});
  process.exitCode = 1;
}
