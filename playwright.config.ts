import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.PLAYWRIGHT_PORT ?? 3100);
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? `http://127.0.0.1:${port}`;

function resolveWorkers(): number {
  const raw = process.env.PLAYWRIGHT_WORKERS?.trim();
  if (raw) {
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed > 0) return parsed;
  }
  return process.env.CI ? 2 : 3;
}

export default defineConfig({
  testDir: "./tests/e2e",
  build: {
    // Prisma 7 生成客户端含 import.meta.url，交给 Node 24 原生 ESM/类型擦除加载，避免被 Playwright 转为 CommonJS。
    external: ["**/src/generated/prisma/**", "**/prisma/seed.ts", "**/src/lib/article-search.ts"],
  },
  fullyParallel: true,
  workers: resolveWorkers(),
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  timeout: 45_000,
  reporter: process.env.CI
    ? [["github"], ["html", { open: "never" }]]
    : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
      grepInvert: /@webkit\b/,
    },
    {
      name: "webkit",
      use: { ...devices["iPhone SE"], viewport: { width: 320, height: 568 } },
      testMatch: /projects-mobile\.spec\.ts/,
      grep: /@webkit\b/,
    },
  ],
  webServer:
    process.env.PLAYWRIGHT_BASE_URL || process.env.PLAYWRIGHT_SKIP_WEBSERVER === "1"
      ? undefined
      : {
          command: "node tests/public-fixture.server.mjs",
          url: `${baseURL}/api/health`,
          timeout: 120_000,
          reuseExistingServer: !process.env.CI,
          // 必须配置 SIGTERM 优雅退出，否则 Playwright 会直接强杀而遗留临时 PostgreSQL 容器。
          gracefulShutdown: { signal: "SIGTERM", timeout: 20_000 },
          env: {
            ...process.env,
            PORT: String(port),
          },
        },
});
