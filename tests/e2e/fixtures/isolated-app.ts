import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { Client } from "pg";
import {
  startTempPostgres,
  type TempPostgresHandle,
} from "../../integration/postgres-fixture";
import {
  copyIsolatedNextProject,
  ISOLATED_NEXT_ENV,
  PRISMA_BIN,
  writeIsolatedNextTsconfig,
} from "../../isolated-next-project.mjs";
import {
  createSessionAuth,
  reservePort,
  startNextServerProcess,
  type RunningNextServer,
  type SessionAuth,
} from "./runtime";

export { createSessionAuth, type SessionAuth };

export interface IsolatedAppOptions {
  dirPrefix: string;
  projectPrefix: string;
  mode?: "dev" | "production";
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

export interface TestUserInput {
  id?: string;
  name: string;
  email: string;
  emailVerified?: boolean;
  firstLoginAt?: Date;
  lastLoginAt?: Date;
  sessionToken?: string;
  googleAccountId?: string;
}

/**
 * 在测试数据库中插入用户及其可选会话与 Google 账号关联记录。
 */
export async function createTestUser(
  db: Pick<Client, "query">,
  input: TestUserInput,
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

export interface BetterAuthEnvOptions {
  origin: string;
  authSecret?: string;
  adminEmails?: string;
}

/**
 * 拼装隔离测试实例的 Better Auth 与管理员邮箱环境变量。
 */
export function buildBetterAuthEnv(options: BetterAuthEnvOptions): Record<string, string> {
  const enabled = Boolean(options.authSecret);
  return {
    BETTER_AUTH_URL: enabled ? options.origin : "",
    BETTER_AUTH_SECRET: options.authSecret ?? "",
    GOOGLE_CLIENT_ID: enabled ? "test-google-client" : "",
    GOOGLE_CLIENT_SECRET: enabled ? "test-google-secret" : "",
    ADMIN_EMAILS: options.adminEmails ?? "",
  };
}

/**
 * 在临时 PostgreSQL 实例上执行 Prisma 迁移。
 */
export function runPrismaMigrateDeploy(
  postgres: Pick<TempPostgresHandle, "root" | "databaseUrl" | "env" | "execOptions">,
  timeout = 60_000,
): void {
  execFileSync(PRISMA_BIN(postgres.root), ["migrate", "deploy"], {
    ...postgres.execOptions,
    env: { ...postgres.env, DATABASE_URL: postgres.databaseUrl },
    stdio: "pipe",
    timeout,
  });
}

/**
 * 在临时目录下复制隔离的 Next.js 工作目录并生成对应 tsconfig，避免争用 `.next/dev/lock`。
 */
export function prepareIsolatedNextDirectory(root: string, baseDirectory: string): string {
  const projectDirectory = join(baseDirectory, "app");
  copyIsolatedNextProject(root, projectDirectory);
  writeIsolatedNextTsconfig(root, projectDirectory);
  return projectDirectory;
}

/**
 * 在临时 PostgreSQL 容器与隔离的 Next.js 目录中启动应用实例，
 * 避免与开发服务器或其他并行测试共用 `.next` 构建产物与数据库。
 */
export async function startIsolatedApp(options: IsolatedAppOptions): Promise<IsolatedAppHandle> {
  const mode = options.mode ?? "dev";
  const postgres = startTempPostgres({
    dirPrefix: options.dirPrefix,
    projectPrefix: options.projectPrefix,
    commandTimeoutMs: 60_000,
    extraEnv: options.extraEnv,
    mutateProcessEnv: false,
  });

  let connectedDb: Client | undefined;
  let runningServer: RunningNextServer | undefined;
  let stopPromise: Promise<void> | undefined;

  const stop = async () => {
    if (stopPromise) return stopPromise;
    stopPromise = (async () => {
      try {
        await runningServer?.stop();
        await connectedDb?.end();
      } finally {
        await postgres.cleanup().catch(() => {});
      }
    })();
    return stopPromise;
  };

  try {
    runPrismaMigrateDeploy(postgres);

    const client = new Client({ connectionString: postgres.databaseUrl });
    await client.connect();
    connectedDb = client;

    const port = await reservePort();
    const origin = `http://127.0.0.1:${port}`;
    await options.seed?.({
      databaseUrl: postgres.databaseUrl,
      origin,
      db: client,
      directory: postgres.directory,
    });

    const projectDirectory = prepareIsolatedNextDirectory(postgres.root, postgres.directory);

    const nextBin = join(projectDirectory, "node_modules", "next", "dist", "bin", "next");
    const appEnv: NodeJS.ProcessEnv = {
      ...postgres.env,
      ...ISOLATED_NEXT_ENV,
      DATABASE_URL: postgres.databaseUrl,
      SITE_URL: origin,
      NEXT_TELEMETRY_DISABLED: "1",
      ...buildBetterAuthEnv({
        origin,
        authSecret: options.authSecret,
        adminEmails: options.adminEmails,
      }),
      ...(options.extraEnv ?? {}),
    };

    if (mode === "production") {
      execFileSync(process.execPath, [nextBin, "build"], {
        cwd: projectDirectory,
        env: appEnv,
        encoding: "utf8",
        timeout: 180_000,
        stdio: "pipe",
      });
    }

    const nextSubcommand = mode === "production" ? "start" : "dev";
    runningServer = await startNextServerProcess({
      commandArgs: [nextBin, nextSubcommand, "--hostname", "127.0.0.1", "--port", String(port)],
      cwd: projectDirectory,
      env: appEnv,
      origin,
      readyPath: options.readyPath,
      label: `Next.js (${nextSubcommand})`,
    });

    return {
      origin,
      databaseUrl: postgres.databaseUrl,
      directory: postgres.directory,
      projectDirectory,
      db: client,
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
