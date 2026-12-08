import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  copyIsolatedNextProject,
  ISOLATED_NEXT_ENV,
  PRISMA_BIN,
  writeIsolatedNextTsconfig,
} from "./isolated-next-project.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const temporaryDirectory = mkdtempSync(join(tmpdir(), "lawson-projects-mobile-"));
const projectDirectory = join(temporaryDirectory, "app");
copyIsolatedNextProject(root, projectDirectory);
writeIsolatedNextTsconfig(root, projectDirectory);
const composeFile = join(temporaryDirectory, "compose.yaml");
const envFile = join(temporaryDirectory, ".env.test");
const composeProject = `lawson-pmob-${randomUUID().slice(0, 8)}`;
const composeArgs = ["compose", "-p", composeProject, "-f", composeFile, "--env-file", envFile];
let server;
let serverExitPromise;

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
  await new Promise((resolve, reject) => listener.close((error) => (error ? reject(error) : resolve())));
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
      } catch {}
      return;
    }
    throw error;
  }
}

async function cleanup() {
  if (server?.pid) {
    const exited = server.exitCode === null ? serverExitPromise ?? once(server, "exit") : null;
    stopServer("SIGTERM");
    if (exited) await Promise.race([exited, delay(5_000)]);
    stopServer("SIGKILL");
  }
  try {
    run("docker", [...composeArgs, "down", "-v"], { timeout: 30_000 });
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

let exitCode = 1;
try {
  const postgresPort = await reservePort();
  const port = await reservePort();
  writeFileSync(envFile, "");
  writeFileSync(
    composeFile,
    `services:
  postgres:
    image: postgres:18-alpine
    environment:
      POSTGRES_USER: test
      POSTGRES_PASSWORD: test
      POSTGRES_DB: test
    ports:
      - "127.0.0.1:${postgresPort}:5432"
    healthcheck:
      test: [CMD-SHELL, "pg_isready -U test -d test"]
      interval: 1s
      timeout: 1s
      retries: 20
`,
  );
  run("docker", [...composeArgs, "up", "-d", "--wait", "postgres"], { timeout: 90_000 });
  const address = run("docker", [...composeArgs, "port", "postgres", "5432"]).trim();
  const databaseUrl = `postgresql://test:test@${address}/test`;
  const environment = {
    ...process.env,
    ...ISOLATED_NEXT_ENV,
    DATABASE_URL: databaseUrl,
    BETTER_AUTH_URL: "",
    BETTER_AUTH_SECRET: "",
    GOOGLE_CLIENT_ID: "",
    GOOGLE_CLIENT_SECRET: "",
    ADMIN_EMAILS: "",
  };
  run(PRISMA_BIN(root), ["migrate", "deploy"], { env: environment, timeout: 60_000 });
  run(process.execPath, [join(root, "tests", "projects-mobile.http.mjs"), "--seed"], {
    env: { ...environment, PROJECTS_MOBILE_TEST_DATABASE_URL: databaseUrl },
    stdio: "inherit",
    timeout: 60_000,
  });

  const origin = `http://127.0.0.1:${port}`;
  let serverOutput = "";
  server = spawn(
    process.execPath,
    [join(root, "node_modules", "next", "dist", "bin", "next"), "dev", "--hostname", "127.0.0.1", "--port", String(port)],
    {
      cwd: projectDirectory,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: environment,
    },
  );
  for (const stream of [server.stdout, server.stderr]) {
    stream.on("data", (chunk) => {
      serverOutput += chunk;
    });
  }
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
      throw new Error(`Next.js 作品移动测试服务启动失败：\n${serverOutput}`);
    }
    try {
      const response = await fetch(`${origin}/api/health`);
      if (response.status === 200) break;
    } catch {}
    await delay(250);
  }
  if (Date.now() >= deadline) {
    throw new Error(`Next.js 作品移动测试服务启动超时：\n${serverOutput}`);
  }

  const result = spawnSync(process.execPath, ["--test", join(root, "tests", "projects-mobile.http.mjs")], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, PROJECTS_MOBILE_ORIGIN: origin },
  });
  if (result.error) throw result.error;
  exitCode = result.status ?? 1;
} finally {
  await cleanup();
}
process.exit(exitCode);
