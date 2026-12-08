import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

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

const REPO_ROOT = resolveRepoRoot();

export interface TempPostgresOptions {
  dirPrefix: string;
  projectPrefix: string;
  commandTimeoutMs?: number;
  extraEnv?: Record<string, string>;
  /** 固定宿主机映射端口（需要在 stop/start 后保持端口不变时指定）。 */
  hostPort?: number;
  /** 是否将 DATABASE_URL 与 TZ 写入当前进程全局环境变量（集成测试默认开启，并行 E2E 可关闭）。 */
  mutateProcessEnv?: boolean;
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
  const mutateProcessEnv = options.mutateProcessEnv ?? true;
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const originalTz = process.env.TZ;
  if (mutateProcessEnv) {
    // pg 按进程时区解析无时区时间，统一为 Prisma 使用的 UTC。
    process.env.TZ = "UTC";
  }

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

  const restoreProcessEnv = () => {
    if (!mutateProcessEnv) return;
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  };

  const cleanup = async () => {
    try {
      execFileSync("docker", [...composeArgs, "down", "-v"], execOptions);
    } finally {
      rmSync(directory, { recursive: true, force: true });
      restoreProcessEnv();
    }
  };

  const portMapping = options.hostPort ? `127.0.0.1:${options.hostPort}:5432` : "127.0.0.1::5432";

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
      - "${portMapping}"
    healthcheck:
      test: [CMD-SHELL, "pg_isready -U test -d test"]
      interval: 1s
      timeout: 1s
      retries: 20
`,
    );

    execFileSync("docker", [...composeArgs, "up", "-d", "--wait", "postgres"], execOptions);
    const address = execFileSync("docker", [...composeArgs, "port", "postgres", "5432"], execOptions)
      .trim()
      .split("\n")[0];
    const databaseUrl = `postgresql://test:test@${address}/test`;
    env.DATABASE_URL = databaseUrl;
    if (mutateProcessEnv) {
      process.env.DATABASE_URL = databaseUrl;
    }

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
    restoreProcessEnv();
    throw error;
  }
}
