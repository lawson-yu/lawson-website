import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  test as base,
  expect,
  type BrowserContext,
  type BrowserContextOptions,
} from "@playwright/test";
import type { PrismaClient } from "../../../src/generated/prisma/client.ts";
import { startTempPostgres } from "../../integration/postgres-fixture";
import {
  copyIsolatedNextProject,
  ISOLATED_NEXT_ENV,
  PRISMA_BIN,
  writeIsolatedNextTsconfig,
} from "../../isolated-next-project.mjs";
import { seedBaselineDatabase } from "./baseline-seed.ts";
import { createPrismaClient, seedDemoDatabase } from "./prisma-esm.mjs";
import {
  reservePort,
  SESSION_COOKIE_NAME,
  signSessionCookieValue,
  startNextServerProcess,
  type RunningNextServer,
} from "./runtime";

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

async function createPublicSiteEnvironment(
  seedMode: PublicSiteSeedMode,
  initialAuthenticated: boolean,
): Promise<{ env: PublicSiteEnvironment; teardown: () => Promise<void> }> {
  const postgresPort = await reservePort();
  const serverPort = await reservePort();
  const currentOrigin = `http://127.0.0.1:${serverPort}`;

  const postgres = startTempPostgres({
    dirPrefix: "lawson-e2e-site-",
    projectPrefix: "lawson-e2e",
    hostPort: postgresPort,
    commandTimeoutMs: 90_000,
    mutateProcessEnv: false,
    extraEnv: ISOLATED_NEXT_ENV,
  });

  const projectDirectory = join(postgres.directory, "app");
  let prisma: PrismaClient | undefined;
  let runningServer: RunningNextServer | undefined;
  let currentServerOutput = "";
  let disposed = false;
  let serverTransition: Promise<unknown> = Promise.resolve();

  const runSerializedServerTransition = <T>(task: () => Promise<T>): Promise<T> => {
    const next = serverTransition.catch(() => {}).then(task);
    serverTransition = next;
    return next;
  };

  const runDocker = (args: string[], timeout = 90_000) =>
    execFileSync("docker", [...postgres.composeArgs, ...args], {
      ...postgres.execOptions,
      stdio: "pipe",
      timeout,
    });

  async function stopServerUnsafe(): Promise<void> {
    if (!runningServer) return;
    currentServerOutput = runningServer.getOutput();
    await runningServer.stop();
    runningServer = undefined;
  }

  async function stopServer(): Promise<void> {
    await runSerializedServerTransition(() => stopServerUnsafe());
  }

  const teardown = async () => {
    disposed = true;
    try {
      await runSerializedServerTransition(() => stopServerUnsafe());
    } finally {
      await prisma?.$disconnect().catch(() => {});
      await postgres.cleanup().catch(() => {});
    }
  };

  async function startServer(options: { authenticated?: boolean } = {}): Promise<string> {
    return runSerializedServerTransition(async () => {
      if (disposed) return currentOrigin;
      const authenticated = options.authenticated ?? false;
      await stopServerUnsafe();
      if (disposed) return currentOrigin;
      currentServerOutput = "";

      const started = await startNextServerProcess({
        commandArgs: [
          join(postgres.root, "node_modules", "next", "dist", "bin", "next"),
          "dev",
          "--hostname",
          "127.0.0.1",
          "--port",
          String(serverPort),
        ],
        cwd: projectDirectory,
        origin: currentOrigin,
        readyPath: "/zh",
        env: {
          ...postgres.env,
          DATABASE_URL: postgres.databaseUrl,
          BETTER_AUTH_URL: authenticated ? currentOrigin : "",
          BETTER_AUTH_SECRET: authenticated ? AUTH_SECRET : "",
          GOOGLE_CLIENT_ID: authenticated ? "test-google-client" : "",
          GOOGLE_CLIENT_SECRET: authenticated ? "test-google-secret" : "",
          ADMIN_EMAILS: authenticated ? OWNER_EMAIL : "",
        },
      });
      if (disposed) {
        await started.stop().catch(() => {});
        return currentOrigin;
      }
      runningServer = started;
      currentServerOutput = runningServer.getOutput();
      return currentOrigin;
    });
  }

  try {
    copyIsolatedNextProject(postgres.root, projectDirectory);
    writeIsolatedNextTsconfig(postgres.root, projectDirectory);

    execFileSync(PRISMA_BIN(postgres.root), ["migrate", "deploy"], {
      ...postgres.execOptions,
      env: { ...postgres.env, DATABASE_URL: postgres.databaseUrl },
      stdio: "pipe",
      timeout: 60_000,
    });

    prisma = await createPrismaClient(postgres.databaseUrl);
    if (seedMode === "demo") {
      await seedDemoDatabase(postgres.databaseUrl);
    } else if (seedMode === "baseline" || seedMode === "cloud") {
      await seedBaselineDatabase(prisma, { includeCloudSiteSetting: seedMode === "cloud" });
    }

    await startServer({ authenticated: initialAuthenticated });
  } catch (error) {
    await teardown().catch(() => {});
    throw error;
  }

  const activePrisma = prisma;
  const sessionCookieValue = (token: string) => signSessionCookieValue(token, AUTH_SECRET);
  const sessionCookie = (token: string) => `${SESSION_COOKIE_NAME}=${sessionCookieValue(token)}`;

  const env: PublicSiteEnvironment = {
    get origin() {
      return currentOrigin;
    },
    get databaseUrl() {
      return postgres.databaseUrl;
    },
    get prisma() {
      return activePrisma;
    },
    get serverOutput() {
      return runningServer?.getOutput() ?? currentServerOutput;
    },
    startServer,
    stopServer,
    restartServer: (options) => startServer(options),
    stopPostgres: () => {
      runDocker(["stop", "postgres"]);
    },
    startPostgres: () => {
      runDocker(["up", "-d", "--wait", "postgres"]);
    },
    pausePostgres: () => {
      runDocker(["pause", "postgres"]);
    },
    unpausePostgres: () => {
      runDocker(["unpause", "postgres"]);
    },
    sessionCookieValue,
    sessionCookie,
    addSessionCookie: async (context, token) => {
      await context.addCookies([
        {
          name: SESSION_COOKIE_NAME,
          value: sessionCookieValue(token),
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
