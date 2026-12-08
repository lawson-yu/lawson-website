import { execFileSync, spawn, type ChildProcess, type ExecFileSyncOptionsWithStringEncoding } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { type Browser, type BrowserContext } from "@playwright/test";
import { makeSignature } from "better-auth/crypto";
import { Client } from "pg";
import {
  copyIsolatedNextProject,
  ISOLATED_NEXT_ENV,
  PRISMA_BIN,
  writeIsolatedNextTsconfig,
} from "../../isolated-next-project.mjs";

export type NextServerMode = "dev" | "start" | "standalone";

export interface ArticlesAppHarness {
  origin: string;
  databaseUrl: string;
  authSecret: string;
  ownerCookieHeader: string;
  ownerCookieValue: string;
  mode: NextServerMode;
  signSessionCookie: (token: string) => Promise<string>;
  createAuthenticatedContext: (browser: Browser, cookieValue?: string) => Promise<BrowserContext>;
  withDatabase: <T>(fn: (database: Client) => Promise<T>) => Promise<T>;
  getServerOutput: () => string;
  stop: () => Promise<void>;
}

const SESSION_COOKIE_NAME = "better-auth.session_token";
const OWNER_EMAIL = "owner@example.test";
const AUTH_SECRET = "temporary-integration-secret-with-over-32-characters";

function resolveRepoRoot(): string {
  let current = resolve(typeof __dirname === "string" ? __dirname : process.cwd());
  while (true) {
    if (existsSync(join(current, "package.json")) && existsSync(join(current, "prisma", "schema.prisma"))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      throw new Error("无法定位仓库根目录");
    }
    current = parent;
  }
}

interface TempPostgresHandle {
  root: string;
  directory: string;
  databaseUrl: string;
  env: NodeJS.ProcessEnv;
  execOptions: ExecFileSyncOptionsWithStringEncoding;
  cleanup: () => Promise<void>;
}

function startTempPostgres(root: string): TempPostgresHandle {
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const originalTz = process.env.TZ;
  process.env.TZ = "UTC";

  const directory = mkdtempSync(join(tmpdir(), "lawson-articles-e2e-"));
  const composeFile = join(directory, "compose.yaml");
  const envFile = join(directory, ".env.test");
  const project = `lawson-articles-e2e-${randomUUID().slice(0, 8)}`;
  const composeArgs = ["compose", "-p", project, "-f", composeFile, "--env-file", envFile];
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    TZ: "UTC",
  };
  const execOptions: ExecFileSyncOptionsWithStringEncoding = {
    cwd: root,
    env,
    encoding: "utf8",
    timeout: 60_000,
  };

  const cleanup = async () => {
    try {
      execFileSync("docker", [...composeArgs, "down", "-v"], execOptions);
    } finally {
      rmSync(directory, { recursive: true, force: true });
      if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = originalDatabaseUrl;
      if (originalTz === undefined) delete process.env.TZ;
      else process.env.TZ = originalTz;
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
    env.DATABASE_URL = databaseUrl;
    process.env.DATABASE_URL = databaseUrl;

    return {
      root,
      directory,
      databaseUrl,
      env,
      execOptions,
      cleanup,
    };
  } catch (error) {
    try {
      execFileSync("docker", [...composeArgs, "down", "-v"], execOptions);
    } catch {
      // 启动失败兜底清理时忽略尚未创建的容器错误。
    }
    rmSync(directory, { recursive: true, force: true });
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
    throw error;
  }
}

async function reservePort(): Promise<number> {
  const listener = createServer();
  await new Promise<void>((resolvePromise, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", () => resolvePromise());
  });
  const address = listener.address();
  if (!address || typeof address === "string") {
    throw new Error("无法分配临时 TCP 端口");
  }
  const { port } = address;
  await new Promise<void>((resolvePromise, reject) => {
    listener.close((error) => (error ? reject(error) : resolvePromise()));
  });
  return port;
}

function resolveNextServerMode(): NextServerMode {
  const requested = process.env.TEST_NEXT_COMMAND;
  if (requested === "start" || requested === "standalone" || requested === "dev") {
    return requested;
  }
  if (!requested) {
    return "dev";
  }
  throw new Error(`不支持的 TEST_NEXT_COMMAND：${requested}`);
}

function stopServerProcessGroup(server: ChildProcess | undefined, signal: NodeJS.Signals) {
  if (!server?.pid) return;
  try {
    process.kill(-server.pid, signal);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ESRCH") return;
    if (code === "EPERM") {
      try {
        execFileSync("/bin/kill", ["-s", signal, `-${server.pid}`], { stdio: "ignore" });
      } catch (fallbackError) {
        const status = (fallbackError as { status?: number }).status;
        const fallbackCode = (fallbackError as NodeJS.ErrnoException).code;
        if (status !== 1 && fallbackCode !== "ESRCH") {
          console.error(`停止 Next.js 进程组失败：${String(fallbackError)}`);
        }
      }
      return;
    }
    throw error;
  }
}

async function seedArticleSuiteFixtures(databaseUrl: string, ownerSessionToken: string) {
  const database = new Client({ connectionString: databaseUrl });
  await database.connect();
  try {
    const publishedArticleId = `fixture-published-article-${randomUUID()}`;
    const aiTagId = `fixture-tag-ai-${randomUUID()}`;
    await database.query(
      `INSERT INTO "Article" ("id", "slug", "title", "excerpt", "bodyLanguage", "body", "coverImageKey", "status", "firstPublishedAt", "updatedAt")
       VALUES ($1, 'published-article', '已发布的文章', '文章摘要。', 'zh', $2, 'articles/test-cover.webp', 'PUBLISHED', '2026-11-20T00:00:00.000Z', NOW())`,
      [publishedArticleId, "## 主要内容\n\n正文中的可见内容。\n\nSetext Heading\n---"],
    );
    await database.query(
      `INSERT INTO "Tag" ("id", "name") VALUES ($1, 'AI') ON CONFLICT ("name") DO UPDATE SET "name" = EXCLUDED."name"`,
      [aiTagId],
    );
    await database.query(
      `INSERT INTO "_ArticleToTag" ("A", "B") SELECT $1, "id" FROM "Tag" WHERE "name" = 'AI'`,
      [publishedArticleId],
    );
    await database.query(
      `INSERT INTO "Article" ("id", "slug", "title", "status", "updatedAt")
       VALUES ($1, 'withdrawn-article', '已撤下的文章', 'WITHDRAWN', NOW()),
              ($2, 'draft-article', '未发布的文章', 'DRAFT', NOW())`,
      [`fixture-withdrawn-article-${randomUUID()}`, `fixture-draft-article-${randomUUID()}`],
    );
    await database.query(
      `INSERT INTO "Project" ("id", "slug", "name", "description", "type", "body", "contentLanguage", "cardTarget", "status", "firstPublishedAt", "updatedAt")
       VALUES
         ('published-internal-project', 'published-internal-project', '已发布作品', '验证生产进程从数据库读取作品。', '实验项目', $1, 'zh', 'INTERNAL', 'PUBLISHED', '2026-11-19T00:00:00.000Z', NOW()),
         ('withdrawn-internal-project', 'withdrawn-internal-project', '已撤下内链作品', '不应公开。', '', NULL, 'zh', 'INTERNAL', 'WITHDRAWN', '2026-11-18T00:00:00.000Z', NOW())`,
      ["## 项目正文\n\n跨语言界面下的项目内容。"],
    );

    const ownerId = `owner-${randomUUID()}`;
    await database.query(
      `INSERT INTO "user" ("id", "name", "email", "emailVerified", "updatedAt")
       VALUES ($1, '隔离测试站长', $2, true, NOW())`,
      [ownerId, OWNER_EMAIL],
    );
    await database.query(
      `INSERT INTO "session" ("id", "token", "userId", "expiresAt", "updatedAt")
       VALUES ($1, $2, $3, NOW() + INTERVAL '1 hour', NOW())`,
      [`session-${randomUUID()}`, ownerSessionToken, ownerId],
    );
  } finally {
    await database.end();
  }
}

export async function startArticlesAppHarness(): Promise<ArticlesAppHarness> {
  const mode = resolveNextServerMode();
  const root = resolveRepoRoot();
  const handle = startTempPostgres(root);

  let server: ChildProcess | undefined;
  let serverExitPromise: Promise<{ code?: number | null; signal?: NodeJS.Signals | null; error?: Error }> | undefined;
  let serverOutput = "";
  let stopPromise: Promise<void> | undefined;

  const stop = async () => {
    if (stopPromise) return stopPromise;
    stopPromise = (async () => {
      try {
        if (server?.pid) {
          const exited = server.exitCode === null ? (serverExitPromise ?? once(server, "exit")) : null;
          stopServerProcessGroup(server, "SIGTERM");
          if (exited) await Promise.race([exited, delay(5_000)]);
          stopServerProcessGroup(server, "SIGKILL");
        }
      } finally {
        await handle.cleanup();
      }
    })();
    return stopPromise;
  };

  try {
    execFileSync(PRISMA_BIN(handle.root), ["migrate", "deploy"], handle.execOptions);
    // prisma/seed.ts 导入了使用 import.meta.url 的 Prisma ESM 客户端，通过 Node 原生 ESM 子进程执行。
    execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        'import { seedDemoDatabase } from "./prisma/seed.ts"; await seedDemoDatabase(process.env.DATABASE_URL);',
      ],
      handle.execOptions,
    );

    const ownerSessionToken = randomUUID();
    await seedArticleSuiteFixtures(handle.databaseUrl, ownerSessionToken);

    const port = await reservePort();
    const origin = `http://127.0.0.1:${port}`;
    const serverEnv: NodeJS.ProcessEnv = {
      ...handle.env,
      HOSTNAME: "127.0.0.1",
      PORT: String(port),
      BETTER_AUTH_URL: origin,
      BETTER_AUTH_SECRET: AUTH_SECRET,
      GOOGLE_CLIENT_ID: "test-client-id",
      GOOGLE_CLIENT_SECRET: "test-client-secret",
      ADMIN_EMAILS: OWNER_EMAIL,
    };

    let spawnArgs: string[];
    let spawnCwd: string;

    if (mode === "standalone") {
      const standaloneDir = join(handle.root, ".next", "standalone");
      if (!existsSync(join(standaloneDir, "server.js"))) {
        throw new Error("未检测到 .next/standalone/server.js，请先运行 pnpm build。");
      }
      spawnArgs = ["server.js"];
      spawnCwd = standaloneDir;
    } else if (mode === "start") {
      if (!existsSync(join(handle.root, ".next", "BUILD_ID"))) {
        throw new Error("未检测到 .next/BUILD_ID，请先运行 pnpm build 后再以 TEST_NEXT_COMMAND=start 运行测试。");
      }
      spawnArgs = [
        join(handle.root, "node_modules", "next", "dist", "bin", "next"),
        "start",
        "--hostname",
        "127.0.0.1",
        "--port",
        String(port),
      ];
      spawnCwd = handle.root;
    } else {
      // dev 模式复制到隔离目录并配置独立 distDir，避免与本地 pnpm dev 争用 .next/dev/lock。
      const projectDirectory = join(handle.directory, "app");
      copyIsolatedNextProject(handle.root, projectDirectory);
      writeIsolatedNextTsconfig(handle.root, projectDirectory);
      Object.assign(serverEnv, ISOLATED_NEXT_ENV);
      spawnArgs = [
        join(handle.root, "node_modules", "next", "dist", "bin", "next"),
        "dev",
        "--hostname",
        "127.0.0.1",
        "--port",
        String(port),
      ];
      spawnCwd = projectDirectory;
    }

    server = spawn(process.execPath, spawnArgs, {
      cwd: spawnCwd,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: serverEnv,
    });
    server.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
      serverOutput += chunk;
    });
    server.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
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

    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      if (server.exitCode !== null || serverError) {
        throw new Error(
          serverError
            ? `Next.js 子进程启动失败：${serverError.message}\n${serverOutput}`
            : `Next.js 提前退出（code=${server.exitCode}）：\n${serverOutput}`,
        );
      }
      try {
        const response = await fetch(`${origin}/api/health`);
        if (response.status === 200) break;
      } catch {
        // 服务尚在监听启动中，继续轮询。
      }
      await delay(250);
    }
    if (Date.now() >= deadline) {
      throw new Error(`Next.js 启动超时：\n${serverOutput}`);
    }

    const signSessionCookie = async (token: string) =>
      `${token}.${await makeSignature(token, AUTH_SECRET)}`;
    const ownerCookieValue = await signSessionCookie(ownerSessionToken);
    const ownerCookieHeader = `${SESSION_COOKIE_NAME}=${ownerCookieValue}`;

    return {
      origin,
      databaseUrl: handle.databaseUrl,
      authSecret: AUTH_SECRET,
      ownerCookieHeader,
      ownerCookieValue,
      mode,
      signSessionCookie,
      createAuthenticatedContext: async (browser: Browser, cookieValue = ownerCookieValue) => {
        const context = await browser.newContext();
        await context.addCookies([
          { name: SESSION_COOKIE_NAME, value: cookieValue, url: origin },
        ]);
        return context;
      },
      withDatabase: async <T>(fn: (database: Client) => Promise<T>): Promise<T> => {
        const database = new Client({ connectionString: handle.databaseUrl });
        await database.connect();
        try {
          return await fn(database);
        } finally {
          await database.end();
        }
      },
      getServerOutput: () => serverOutput,
      stop,
    };
  } catch (error) {
    await stop().catch(() => {});
    throw error;
  }
}
