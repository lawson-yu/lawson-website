import { defineConfig, devices } from "@playwright/test";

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
  fullyParallel: true,
  workers: resolveWorkers(),
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  timeout: 45_000,
  reporter: process.env.CI
    ? [["github"], ["html", { open: "never" }]]
    : [["list"], ["html", { open: "never" }]],
  use: {
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
