import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Pool } from "pg";
import {
  copyIsolatedNextProject,
  ISOLATED_NEXT_ENV,
  PRISMA_BIN,
  writeIsolatedNextTsconfig,
} from "../isolated-next-project.mjs";

const REPO_ROOT = resolve(__dirname, "../..");

export interface IsolatedE2EServerOptions {
  dirPrefix: string;
  projectPrefix: string;
  env?: Record<string, string>;
  readinessPath?: string;
  seed?: (db: Pool, databaseUrl: string) => Promise<void>;
}

export interface IsolatedE2EServer {
  origin: string;
  databaseUrl: string;
  db: Pool;
  stop: () => Promise<void>;
}

async function reservePort(): Promise<number> {
  const listener = createServer();
  await new Promise<void>((resolvePromise, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", () => resolvePromise());
  });
  const address = listener.address();
  await new Promise<void>((resolvePromise, reject) => {
    listener.close((error) => (error ? reject(error) : resolvePromise()));
  });
  if (!address || typeof address === "string") {
    throw new Error("无法分配本地测试端口");
  }
  return address.port;
}

function stopProcessGroup(server: ChildProcess | undefined, signal: NodeJS.Signals) {
  if (!server?.pid) return;
  try {
    process.kill(-server.pid, signal);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ESRCH") return;
    if (code === "EPERM") {
      try {
        execFileSync("/bin/kill", ["-s", signal, `-${server.pid}`], { stdio: "ignore" });
      } catch {
        // 进程已退出时忽略
      }
      return;
    }
    throw error;
  }
}

export function createSignedSessionCookie(token: string, secret: string, origin: string) {
  const signature = createHmac("sha256", secret).update(token).digest("base64");
  const value = encodeURIComponent(`${token}.${signature}`);
  return {
    name: "better-auth.session_token",
    value,
    url: origin,
    httpOnly: true,
    header: `better-auth.session_token=${value}`,
  };
}

export function runDemoSeed(databaseUrl: string) {
  execFileSync(process.execPath, [join(REPO_ROOT, "tests", "e2e", "seed-demo.mjs"), databaseUrl], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 60_000,
  });
}

export async function createTestUser(
  db: Pool,
  input: {
    id?: string;
    name: string;
    email: string;
    emailVerified?: boolean;
    firstLoginAt?: Date;
    lastLoginAt?: Date;
    sessionToken?: string;
    googleAccountId?: string;
  },
): Promise<string> {
  const id = input.id ?? randomUUID();
  const now = new Date();
  await db.query(
    `INSERT INTO "user" ("id", "name", "email", "emailVerified", "firstLoginAt", "lastLoginAt", "createdAt", "updatedAt")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      id,
      input.name,
      input.email,
      input.emailVerified ?? true,
      input.firstLoginAt ?? null,
      input.lastLoginAt ?? null,
      now,
      now,
    ],
  );
  if (input.sessionToken) {
    await db.query(
      `INSERT INTO "session" ("id", "expiresAt", "token", "createdAt", "updatedAt", "userId")
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [randomUUID(), new Date(Date.now() + 3_600_000), input.sessionToken, now, now, id],
    );
  }
  if (input.googleAccountId) {
    await db.query(
      `INSERT INTO "account" ("id", "accountId", "providerId", "userId", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [randomUUID(), input.googleAccountId, "google", id, now, now],
    );
  }
  return id;
}

export async function startIsolatedE2EServer(
  options: IsolatedE2EServerOptions,
): Promise<IsolatedE2EServer> {
  const directory = mkdtempSync(join(tmpdir(), options.dirPrefix));
  const composeFile = join(directory, "compose.yaml");
  const envFile = join(directory, ".env.test");
  const project = `${options.projectPrefix}-${randomUUID().slice(0, 8)}`;
  const composeArgs = ["compose", "-p", project, "-f", composeFile, "--env-file", envFile];
  const execEnv: NodeJS.ProcessEnv = { ...process.env, TZ: "UTC" };
  const execOptions = {
    cwd: REPO_ROOT,
    env: execEnv,
    encoding: "utf8" as const,
    timeout: 60_000,
  };

  let db: Pool | undefined;
  let server: ChildProcess | undefined;
  let serverExitPromise: Promise<{ code?: number | null; signal?: string | null; error?: Error }> | undefined;

  const stop = async () => {
    try {
      if (server?.pid) {
        const exited = server.exitCode === null ? (serverExitPromise ?? once(server, "exit")) : null;
        stopProcessGroup(server, "SIGTERM");
        if (exited) await Promise.race([exited, delay(5_000)]);
        stopProcessGroup(server, "SIGKILL");
      }
      await db?.end();
    } finally {
      try {
        execFileSync("docker", [...composeArgs, "down", "-v"], execOptions);
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    }
  };

  try {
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
      - "127.0.0.1::5432"
    healthcheck:
      test: [CMD-SHELL, "pg_isready -U test -d test"]
      interval: 1s
      timeout: 1s
      retries: 20
`,
    );

    execFileSync("docker", [...composeArgs, "up", "-d", "--wait", "postgres"], execOptions);
    const address = execFileSync("docker", [...composeArgs, "port", "postgres", "5432"], execOptions).trim();
    const databaseUrl = `postgresql://test:test@${address}/test`;
    execEnv.DATABASE_URL = databaseUrl;

    const projectDirectory = join(directory, "app");
    copyIsolatedNextProject(REPO_ROOT, projectDirectory);
    writeIsolatedNextTsconfig(REPO_ROOT, projectDirectory);

    execFileSync(PRISMA_BIN(REPO_ROOT), ["migrate", "deploy"], execOptions);

    db = new Pool({ connectionString: databaseUrl });

    if (options.seed) {
      await options.seed(db, databaseUrl);
    }

    const port = await reservePort();
    const origin = `http://127.0.0.1:${port}`;
    const serverEnv: NodeJS.ProcessEnv = {
      ...execEnv,
      ...ISOLATED_NEXT_ENV,
      DATABASE_URL: databaseUrl,
      NEXT_TELEMETRY_DISABLED: "1",
      ...options.env,
      // 替换测试环境中可能存在的占位符，确保服务端和签名都使用真实 origin。
      ...(options.env?.BETTER_AUTH_URL === "__ORIGIN__" ? { BETTER_AUTH_URL: origin } : {}),
    };

    let serverOutput = "";
    server = spawn(
      process.execPath,
      [
        join(REPO_ROOT, "node_modules", "next", "dist", "bin", "next"),
        "dev",
        "--hostname",
        "127.0.0.1",
        "--port",
        String(port),
      ],
      {
        cwd: projectDirectory,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: serverEnv,
      },
    );
    server.stdout?.on("data", (chunk) => {
      serverOutput += chunk;
    });
    server.stderr?.on("data", (chunk) => {
      serverOutput += chunk;
    });

    let serverError: Error | undefined;
    serverExitPromise = new Promise((resolvePromise) => {
      server?.once("exit", (code, signal) => resolvePromise({ code, signal }));
      server?.once("error", (error) => {
        serverError = error;
        resolvePromise({ error });
      });
    });

    const readinessPath = options.readinessPath ?? "/zh";
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      if (server.exitCode !== null || serverError) {
        throw new Error(
          serverError
            ? `Next.js 子进程启动失败：${serverError.message}`
            : `开发服务器提前退出（${server.exitCode}）：\n${serverOutput}`,
        );
      }
      try {
        const response = await fetch(`${origin}${readinessPath}`);
        if (response.status === 200) break;
      } catch {
        // 等待开发服务器就绪
      }
      await delay(250);
    }
    if (Date.now() >= deadline) {
      throw new Error(`开发服务器启动超时：\n${serverOutput}`);
    }

    return {
      origin,
      databaseUrl,
      db,
      stop,
    };
  } catch (error) {
    await stop().catch(() => {});
    throw error;
  }
}
