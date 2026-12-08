import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  test as base,
  expect,
  type BrowserContext,
  type BrowserContextOptions,
} from "@playwright/test";
import type { PrismaClient } from "../../../src/generated/prisma/client.ts";
import {
  copyIsolatedNextProject,
  ISOLATED_NEXT_ENV,
  PRISMA_BIN,
  writeIsolatedNextTsconfig,
} from "../../isolated-next-project.mjs";
import { seedBaselineDatabase } from "./baseline-seed.ts";
import { createPrismaClient, seedDemoDatabase } from "./prisma-esm.mjs";

export const OWNER_EMAIL = "owner@example.test";
export const AUTH_SECRET = "lawson-site-settings-http-test-secret-32-bytes";
export const WEBGL_LAUNCH_ARGS = [
  "--enable-webgl",
  "--enable-unsafe-swiftshader",
  "--use-gl=angle",
  "--use-angle=swiftshader",
];

export type PublicSiteSeedMode = "baseline" | "cloud" | "demo" | "empty";

export interface SessionCookieInfo {
  userId: string;
  token: string;
  cookieHeader: string;
  cookieValue: string;
  cleanup: () => Promise<void>;
}

export interface PublicSiteEnvironment {
  readonly origin: string;
  readonly databaseUrl: string;
  readonly prisma: PrismaClient;
  readonly serverOutput: string;
  startServer: (options?: { authenticated?: boolean }) => Promise<string>;
  stopServer: () => Promise<void>;
  restartServer: (options?: { authenticated?: boolean }) => Promise<string>;
  stopPostgres: () => void;
  startPostgres: () => void;
  pausePostgres: () => void;
  unpausePostgres: () => void;
  sessionCookieValue: (token: string) => string;
  sessionCookie: (token: string) => string;
  addSessionCookie: (context: BrowserContext, token: string) => Promise<void>;
  createSessionCookie: (options?: {
    email?: string;
    name?: string;
    idPrefix?: string;
  }) => Promise<SessionCookieInfo>;
  fetchPath: (path: string, init?: RequestInit) => Promise<Response>;
  fetchHtml: (path: string, init?: RequestInit) => Promise<{ response: Response; html: string }>;
}

export interface PublicSiteWorkerOptions {
  publicSiteSeed: PublicSiteSeedMode;
  publicSiteAuthenticated: boolean;
}

export interface PublicSiteFixtures {
  newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>;
}

export interface PublicSiteWorkerFixtures extends PublicSiteWorkerOptions {
  publicSite: PublicSiteEnvironment;
}

const root = typeof __dirname === "string"
  ? dirname(dirname(dirname(__dirname)))
  : process.cwd();

async function reservePort(): Promise<number> {
  const listener = createServer();
  await new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", () => resolve());
  });
  const address = listener.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise<void>((resolve, reject) =>
    listener.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}

function signalProcessGroup(server: ChildProcess | undefined, signal: NodeJS.Signals): void {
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
        const status = (fallbackError as { status?: number; code?: string }).status;
        const fallbackCode = (fallbackError as { code?: string }).code;
        if (status !== 1 && fallbackCode !== "ESRCH") {
          throw fallbackError;
        }
      }
      return;
    }
    throw error;
  }
}

function computeSessionCookieValue(token: string): string {
  const signature = createHmac("sha256", AUTH_SECRET).update(token).digest("base64");
  return encodeURIComponent(`${token}.${signature}`);
}

async function createPublicSiteEnvironment(
  seedMode: PublicSiteSeedMode,
  initialAuthenticated: boolean,
): Promise<{ env: PublicSiteEnvironment; teardown: () => Promise<void> }> {
  const testDirectory = mkdtempSync(join(tmpdir(), "lawson-e2e-site-"));
  const projectDirectory = join(testDirectory, "app");
  copyIsolatedNextProject(root, projectDirectory);
  writeIsolatedNextTsconfig(root, projectDirectory);

  const composeFile = join(testDirectory, "compose.yaml");
  const envFile = join(testDirectory, ".env.test");
  const composeProject = `lawson-e2e-${randomUUID().slice(0, 8)}`;
  const composeArgs = ["compose", "-p", composeProject, "-f", composeFile, "--env-file", envFile];
  const baseEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ...ISOLATED_NEXT_ENV,
    COMPOSE_PROJECT_NAME: composeProject,
    COMPOSE_FILE: composeFile,
    ENV_FILE: envFile,
  };

  const run = (command: string, args: string[], env = baseEnv, timeout = 90_000) =>
    execFileSync(command, args, {
      cwd: root,
      env,
      encoding: "utf8",
      stdio: "pipe",
      timeout,
    });

  let prisma: PrismaClient | undefined;
  let server: ChildProcess | undefined;
  let serverExitPromise: Promise<{ code?: number | null; signal?: NodeJS.Signals | null; error?: Error }> | undefined;
  const serverPort = await reservePort();
  const currentOrigin = `http://127.0.0.1:${serverPort}`;
  let currentServerOutput = "";
  let databaseUrl = "";

  const teardown = async () => {
    try {
      await stopServer();
    } finally {
      await prisma?.$disconnect().catch(() => {});
      try {
        run("docker", [...composeArgs, "down", "-v"], baseEnv, 30_000);
      } finally {
        rmSync(testDirectory, { recursive: true, force: true });
      }
    }
  };

  async function stopServer(): Promise<void> {
    if (!server) return;
    if (server.exitCode !== null) {
      signalProcessGroup(server, "SIGKILL");
      server = undefined;
      serverExitPromise = undefined;
      return;
    }
    const exit = serverExitPromise ?? once(server, "exit");
    signalProcessGroup(server, "SIGTERM");
    await Promise.race([exit, delay(5_000)]);
    signalProcessGroup(server, "SIGKILL");
    if (server.exitCode === null) await exit;
    server = undefined;
    serverExitPromise = undefined;
  }

  async function startServer(options: { authenticated?: boolean } = {}): Promise<string> {
    const authenticated = options.authenticated ?? false;
    await stopServer();
    const origin = currentOrigin;
    currentServerOutput = "";

    const child = spawn(
      process.execPath,
      [join(root, "node_modules", "next", "dist", "bin", "next"), "dev", "--hostname", "127.0.0.1", "--port", String(serverPort)],
      {
        cwd: projectDirectory,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...baseEnv,
          DATABASE_URL: databaseUrl,
          BETTER_AUTH_URL: authenticated ? origin : "",
          BETTER_AUTH_SECRET: authenticated ? AUTH_SECRET : "",
          GOOGLE_CLIENT_ID: authenticated ? "test-google-client" : "",
          GOOGLE_CLIENT_SECRET: authenticated ? "test-google-secret" : "",
          ADMIN_EMAILS: authenticated ? OWNER_EMAIL : "",
        },
      },
    );
    server = child;
    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
      currentServerOutput += chunk;
    });
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
      currentServerOutput += chunk;
    });

    let serverError: Error | undefined;
    serverExitPromise = new Promise((resolve) => {
      child.once("exit", (code, signal) => resolve({ code, signal }));
      child.once("error", (error) => {
        serverError = error;
        resolve({ error });
      });
    });

    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null || serverError) {
        throw new Error(
          serverError
            ? `Next.js 子进程启动失败：${serverError.message}`
            : `Next.js 提前退出：\n${currentServerOutput}`,
        );
      }
      try {
        const response = await fetch(`${origin}/zh`);
        if (response.status === 200) {
          return origin;
        }
      } catch {
        // 服务尚在监听启动中，稍后重试轮询。
      }
      await delay(250);
    }
    throw new Error(`Next.js 启动超时：\n${currentServerOutput}`);
  }

  try {
    writeFileSync(envFile, "");
    const postgresPort = await reservePort();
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

    run("docker", [...composeArgs, "up", "-d", "--wait", "postgres"]);
    const address = run("docker", [...composeArgs, "port", "postgres", "5432"]).trim();
    databaseUrl = `postgresql://test:test@${address}/test`;
    const dbEnv: NodeJS.ProcessEnv = { ...baseEnv, DATABASE_URL: databaseUrl };
    run(PRISMA_BIN(root), ["migrate", "deploy"], dbEnv, 60_000);

    prisma = await createPrismaClient(databaseUrl);
    if (seedMode === "demo") {
      await seedDemoDatabase(databaseUrl);
    } else if (seedMode === "baseline" || seedMode === "cloud") {
      await seedBaselineDatabase(prisma, { includeCloudSiteSetting: seedMode === "cloud" });
    }

    await startServer({ authenticated: initialAuthenticated });
  } catch (error) {
    await teardown().catch(() => {});
    throw error;
  }

  const activePrisma = prisma;
  const sessionCookieValue = (token: string) => computeSessionCookieValue(token);
  const sessionCookie = (token: string) => `better-auth.session_token=${computeSessionCookieValue(token)}`;

  const env: PublicSiteEnvironment = {
    get origin() {
      return currentOrigin;
    },
    get databaseUrl() {
      return databaseUrl;
    },
    get prisma() {
      return activePrisma;
    },
    get serverOutput() {
      return currentServerOutput;
    },
    startServer,
    stopServer,
    restartServer: (options) => startServer(options),
    stopPostgres: () => {
      run("docker", [...composeArgs, "stop", "postgres"]);
    },
    startPostgres: () => {
      run("docker", [...composeArgs, "up", "-d", "--wait", "postgres"]);
    },
    pausePostgres: () => {
      run("docker", [...composeArgs, "pause", "postgres"]);
    },
    unpausePostgres: () => {
      run("docker", [...composeArgs, "unpause", "postgres"]);
    },
    sessionCookieValue,
    sessionCookie,
    addSessionCookie: async (context, token) => {
      await context.addCookies([
        {
          name: "better-auth.session_token",
          value: computeSessionCookieValue(token),
          url: currentOrigin,
        },
      ]);
    },
    createSessionCookie: async ({
      email = OWNER_EMAIL,
      name = "隔离验收账号",
      idPrefix = "e2e-user",
    } = {}) => {
      const token = randomUUID();
      const existing = await activePrisma.user.findUnique({ where: { email } });
      const user = existing ?? await activePrisma.user.create({
        data: {
          id: `${idPrefix}-${randomUUID()}`,
          name,
          email,
          emailVerified: true,
        },
      });
      await activePrisma.session.create({
        data: {
          id: `${idPrefix}-session-${randomUUID()}`,
          token,
          userId: user.id,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      });
      return {
        userId: user.id,
        token,
        cookieHeader: sessionCookie(token),
        cookieValue: sessionCookieValue(token),
        cleanup: async () => {
          await activePrisma.session.deleteMany({ where: { token } });
          if (!existing) {
            await activePrisma.user.deleteMany({ where: { id: user.id } });
          }
        },
      };
    },
    fetchPath: (path, init) => fetch(`${currentOrigin}${path}`, init),
    fetchHtml: async (path, init) => {
      const response = await fetch(`${currentOrigin}${path}`, init);
      return { response, html: await response.text() };
    },
  };

  return { env, teardown };
}

export const test = base.extend<PublicSiteFixtures, PublicSiteWorkerFixtures>({
  launchOptions: async ({ launchOptions }, runFixture) => {
    const existingArgs = launchOptions.args ?? [];
    const mergedArgs = [...new Set([...existingArgs, ...WEBGL_LAUNCH_ARGS])];
    await runFixture({ ...launchOptions, args: mergedArgs });
  },
  publicSiteSeed: ["baseline", { scope: "worker", option: true }],
  publicSiteAuthenticated: [false, { scope: "worker", option: true }],
  publicSite: [
    async ({ publicSiteSeed, publicSiteAuthenticated }, runFixture) => {
      const { env, teardown } = await createPublicSiteEnvironment(
        publicSiteSeed,
        publicSiteAuthenticated,
      );
      try {
        await runFixture(env);
      } finally {
        await teardown();
      }
    },
    { scope: "worker", timeout: 150_000 },
  ],
  baseURL: async ({ publicSite }, runFixture) => {
    await runFixture(publicSite.origin);
  },
  newContext: async ({ browser, publicSite }, runFixture) => {
    const contexts: BrowserContext[] = [];
    const factory = async (options: BrowserContextOptions = {}) => {
      const context = await browser.newContext({
        baseURL: publicSite.origin,
        ...options,
      });
      contexts.push(context);
      return context;
    };
    try {
      await runFixture(factory);
    } finally {
      await Promise.all(contexts.map((context) => context.close().catch(() => {})));
    }
  },
});

export { expect };
