import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

export interface TempPostgresOptions {
  dirPrefix: string;
  projectPrefix: string;
  commandTimeoutMs?: number;
  extraEnv?: Record<string, string>;
}

export interface TempPostgresHandle {
  root: string;
  directory: string;
  composeArgs: string[];
  databaseUrl: string;
  env: NodeJS.ProcessEnv;
  execOptions: ExecFileSyncOptionsWithStringEncoding;
  cleanup: () => Promise<void>;
}

export function startTempPostgres(options: TempPostgresOptions): TempPostgresHandle {
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const originalTz = process.env.TZ;
  // pg 按进程时区解析无时区时间，统一为 Prisma 使用的 UTC。
  process.env.TZ = "UTC";

  const directory = mkdtempSync(join(tmpdir(), options.dirPrefix));
  const composeFile = join(directory, "compose.yaml");
  const envFile = join(directory, ".env.test");
  const project = `${options.projectPrefix}-${randomUUID().slice(0, 8)}`;
  const composeArgs = ["compose", "-p", project, "-f", composeFile, "--env-file", envFile];
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    TZ: "UTC",
    ...options.extraEnv,
  };
  const execOptions: ExecFileSyncOptionsWithStringEncoding = {
    cwd: REPO_ROOT,
    env,
    encoding: "utf8",
    timeout: options.commandTimeoutMs ?? 45_000,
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
      root: REPO_ROOT,
      directory,
      composeArgs,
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
