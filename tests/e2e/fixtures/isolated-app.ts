import { execFileSync, spawn, type ChildProcess, type ExecFileSyncOptionsWithStringEncoding } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { makeSignature } from "better-auth/crypto";
import { Client } from "pg";
import {
  copyIsolatedNextProject,
  ISOLATED_NEXT_ENV,
  PRISMA_BIN,
  writeIsolatedNextTsconfig,
} from "../../isolated-next-project.mjs";

const REPO_ROOT = resolve(__dirname, "../../..");

export interface IsolatedAppOptions {
  dirPrefix: string;
  projectPrefix: string;
  mode: "dev" | "production";
  authSecret?: string;
  adminEmails?: string;
  readyPath?: string;
  extraEnv?: Record<string, string>;
  seed?: (context: {
    databaseUrl: string;
    origin: string;
    db: Client;
    directory: string;
  }) => Promise<void> | void;
}

export interface IsolatedAppHandle {
  origin: string;
  databaseUrl: string;
  directory: string;
  projectDirectory: string;
  db: Client;
  stop: () => Promise<void>;
}

async function reservePort(): Promise<number> {
  const listener = createServer();
  await new Promise<void>((resolvePromise, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolvePromise);
  });
  const address = listener.address();
  if (!address || typeof address === "string") {
    throw new Error("无法分配本地端口");
  }
  const { port } = address;
  await new Promise<void>((resolvePromise, reject) =>
    listener.close((error) => (error ? reject(error) : resolvePromise())),
  );
  return port;
}

function signalProcessGroup(child: ChildProcess | undefined, signal: NodeJS.Signals): void {
  if (!child?.pid) return;
  try {
    process.kill(-child.pid, signal);
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ESRCH") {
      return;
    }
    throw error;
  }
}

async function stopServerProcess(child: ChildProcess | undefined): Promise<void> {
  if (!child) return;
  if (child.exitCode !== null) {
    signalProcessGroup(child, "SIGKILL");
    return;
  }
  const exited = once(child, "exit");
  signalProcessGroup(child, "SIGTERM");
  await Promise.race([exited, delay(5_000)]);
  signalProcessGroup(child, "SIGKILL");
  if (child.exitCode === null) {
    await Promise.race([exited, delay(2_000)]);
  }
}

export async function createSessionAuth(token: string, secret: string) {
  const signedValue = `${token}.${await makeSignature(token, secret)}`;
  return {
    cookieHeader: `better-auth.session_token=${signedValue}`,
    playwrightCookie(origin: string) {
      return {
        name: "better-auth.session_token",
        value: encodeURIComponent(signedValue),
        url: origin,
      };
    },
  };
}

/**
 * 在临时 PostgreSQL 容器与隔离的 Next.js 目录中启动应用实例，
 * 避免与开发服务器或其他并行测试共用 `.next` 构建产物与数据库。
 */
export async function startIsolatedApp(options: IsolatedAppOptions): Promise<IsolatedAppHandle> {
  const directory = mkdtempSync(join(tmpdir(), options.dirPrefix));
  const composeFile = join(directory, "compose.yaml");
  const envFile = join(directory, ".env.test");
  const composeProject = `${options.projectPrefix}-${randomUUID().slice(0, 8)}`;
  const composeArgs = ["compose", "-p", composeProject, "-f", composeFile, "--env-file", envFile];
  const baseEnv: NodeJS.ProcessEnv = {
    ...process.env,
    TZ: "UTC",
    ...(options.extraEnv ?? {}),
  };
  const execOptions: ExecFileSyncOptionsWithStringEncoding = {
    cwd: REPO_ROOT,
    env: baseEnv,
    encoding: "utf8",
    timeout: 60_000,
  };

  let connectedDb: Client | undefined;
  let server: ChildProcess | undefined;
  let stopped = false;

  const stop = async () => {
    if (stopped) return;
    stopped = true;
    try {
      await stopServerProcess(server);
      await connectedDb?.end();
    } finally {
      try {
        execFileSync("docker", [...composeArgs, "down", "-v"], execOptions);
      } catch {
        // 启动失败兜底清理时忽略尚未创建的容器错误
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
    const address = execFileSync(
      "docker",
      [...composeArgs, "port", "postgres", "5432"],
      execOptions,
    )
      .trim()
      .split("\n")[0];
    const databaseUrl = `postgresql://test:test@${address}/test`;
    baseEnv.DATABASE_URL = databaseUrl;

    execFileSync(PRISMA_BIN(REPO_ROOT), ["migrate", "deploy"], {
      ...execOptions,
      env: baseEnv,
      stdio: "pipe",
    });

    const client = new Client({ connectionString: databaseUrl });
    await client.connect();
    connectedDb = client;

    const port = await reservePort();
    const origin = `http://127.0.0.1:${port}`;
    await options.seed?.({
      databaseUrl,
      origin,
      db: client,
      directory,
    });

    const projectDirectory = join(directory, "app");
    copyIsolatedNextProject(REPO_ROOT, projectDirectory);
    writeIsolatedNextTsconfig(REPO_ROOT, projectDirectory);

    const nextBin = join(projectDirectory, "node_modules", "next", "dist", "bin", "next");
    const appEnv: NodeJS.ProcessEnv = {
      ...baseEnv,
      ...ISOLATED_NEXT_ENV,
      DATABASE_URL: databaseUrl,
      SITE_URL: origin,
      BETTER_AUTH_URL: options.authSecret ? origin : "",
      BETTER_AUTH_SECRET: options.authSecret ?? "",
      GOOGLE_CLIENT_ID: options.authSecret ? "test-google-client" : "",
      GOOGLE_CLIENT_SECRET: options.authSecret ? "test-google-secret" : "",
      ADMIN_EMAILS: options.adminEmails ?? "",
      ...(options.extraEnv ?? {}),
    };

    if (options.mode === "production") {
      execFileSync(process.execPath, [nextBin, "build"], {
        cwd: projectDirectory,
        env: appEnv,
        encoding: "utf8",
        timeout: 180_000,
        stdio: "pipe",
      });
    }

    const nextSubcommand = options.mode === "production" ? "start" : "dev";
    let serverOutput = "";
    server = spawn(
      process.execPath,
      [nextBin, nextSubcommand, "--hostname", "127.0.0.1", "--port", String(port)],
      {
        cwd: projectDirectory,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: appEnv,
      },
    );
    server.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
      serverOutput += chunk;
    });
    server.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
      serverOutput += chunk;
    });

    const readyUrl = `${origin}${options.readyPath ?? "/api/health"}`;
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      if (server.exitCode !== null) {
        throw new Error(`Next.js (${nextSubcommand}) 提前退出：\n${serverOutput}`);
      }
      try {
        const response = await fetch(readyUrl);
        if (response.status === 200) {
          return {
            origin,
            databaseUrl,
            directory,
            projectDirectory,
            db: client,
            stop,
          };
        }
      } catch {
        // 等待服务监听就绪
      }
      await delay(250);
    }

    throw new Error(`Next.js (${nextSubcommand}) 启动超时：\n${serverOutput}`);
  } catch (error) {
    await stop();
    throw error;
  }
}
