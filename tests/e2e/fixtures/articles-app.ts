import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { type Browser, type BrowserContext } from "@playwright/test";
import { Client } from "pg";
import { startTempPostgres } from "../../integration/postgres-fixture";
import { ISOLATED_NEXT_ENV } from "../../isolated-next-project.mjs";
import {
  buildBetterAuthEnv,
  createTestUser,
  prepareIsolatedNextDirectory,
  runPrismaMigrateDeploy,
} from "./isolated-app";
import { seedDemoDatabase } from "./prisma-esm.mjs";
import {
  createSessionAuth,
  reservePort,
  SESSION_COOKIE_NAME,
  signSessionCookieValue,
  startNextServerProcess,
  type RunningNextServer,
} from "./runtime";

export type NextServerMode = "dev" | "start";

export interface ArticlesAppHarness {
  origin: string;
  databaseUrl: string;
  authSecret: string;
  ownerCookieHeader: string;
  ownerCookieValue: string;
  mode: NextServerMode;
  signSessionCookie: (token: string) => string;
  createAuthenticatedContext: (browser: Browser, cookieValue?: string) => Promise<BrowserContext>;
  withDatabase: <T>(fn: (database: Client) => Promise<T>) => Promise<T>;
  getServerOutput: () => string;
  stop: () => Promise<void>;
}

const OWNER_EMAIL = "owner@example.test";
const AUTH_SECRET = "temporary-integration-secret-with-over-32-characters";

function resolveNextServerMode(): NextServerMode {
  const requested = process.env.TEST_NEXT_COMMAND;
  if (requested === "start" || requested === "dev") {
    return requested;
  }
  if (!requested) {
    return "dev";
  }
  throw new Error(`不支持的 TEST_NEXT_COMMAND：${requested}`);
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

    await createTestUser(database, {
      id: `owner-${randomUUID()}`,
      name: "隔离测试站长",
      email: OWNER_EMAIL,
      sessionToken: ownerSessionToken,
    });
  } finally {
    await database.end();
  }
}

export async function startArticlesAppHarness(): Promise<ArticlesAppHarness> {
  const mode = resolveNextServerMode();
  const handle = startTempPostgres({
    dirPrefix: "lawson-articles-e2e-",
    projectPrefix: "lawson-articles-e2e",
    commandTimeoutMs: 60_000,
    mutateProcessEnv: false,
  });

  let runningServer: RunningNextServer | undefined;
  let stopPromise: Promise<void> | undefined;

  const stop = async () => {
    if (stopPromise) return stopPromise;
    stopPromise = (async () => {
      try {
        await runningServer?.stop();
      } finally {
        await handle.cleanup().catch(() => {});
      }
    })();
    return stopPromise;
  };

  try {
    runPrismaMigrateDeploy(handle);
    await seedDemoDatabase(handle.databaseUrl);

    const ownerSessionToken = randomUUID();
    await seedArticleSuiteFixtures(handle.databaseUrl, ownerSessionToken);

    const port = await reservePort();
    const origin = `http://127.0.0.1:${port}`;
    const serverEnv: NodeJS.ProcessEnv = {
      ...handle.env,
      HOSTNAME: "127.0.0.1",
      PORT: String(port),
      ...buildBetterAuthEnv({
        origin,
        authSecret: AUTH_SECRET,
        adminEmails: OWNER_EMAIL,
      }),
    };

    let commandArgs: string[];
    let spawnCwd: string;

    if (mode === "start") {
      if (!existsSync(join(handle.root, ".next", "BUILD_ID"))) {
        throw new Error("未检测到 .next/BUILD_ID，请先运行 pnpm build 后再以 TEST_NEXT_COMMAND=start 运行测试。");
      }
      commandArgs = [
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
      const projectDirectory = prepareIsolatedNextDirectory(handle.root, handle.directory);
      Object.assign(serverEnv, ISOLATED_NEXT_ENV);
      commandArgs = [
        join(handle.root, "node_modules", "next", "dist", "bin", "next"),
        "dev",
        "--hostname",
        "127.0.0.1",
        "--port",
        String(port),
      ];
      spawnCwd = projectDirectory;
    }

    runningServer = await startNextServerProcess({
      commandArgs,
      cwd: spawnCwd,
      env: serverEnv,
      origin,
      readyPath: "/api/health",
    });

    const ownerAuth = createSessionAuth(ownerSessionToken, AUTH_SECRET);

    return {
      origin,
      databaseUrl: handle.databaseUrl,
      authSecret: AUTH_SECRET,
      ownerCookieHeader: ownerAuth.cookieHeader,
      ownerCookieValue: ownerAuth.cookieValue,
      mode,
      signSessionCookie: (token: string) => signSessionCookieValue(token, AUTH_SECRET),
      createAuthenticatedContext: async (browser: Browser, cookieValue = ownerAuth.cookieValue) => {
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
      getServerOutput: () => runningServer?.getOutput() ?? "",
      stop,
    };
  } catch (error) {
    await stop().catch(() => {});
    throw error;
  }
}
