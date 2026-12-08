import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";

const root = resolve(__dirname, "../..");
const readRepoFile = (relativePath: string) =>
  readFileSync(resolve(root, relativePath), "utf8");

interface WorkflowJob {
  id: string;
  body: string;
  condition: string | null;
  needs: string | null;
}

function extractTopLevelSection(yml: string, key: string): string {
  const match = new RegExp(`^${key}:\\n([\\s\\S]*?)(?=^\\S|(?![\\s\\S]))`, "m").exec(yml);
  return match?.[1] ?? "";
}

function parseWorkflowJobs(yml: string): Map<string, WorkflowJob> {
  const jobsSection = extractTopLevelSection(yml, "jobs");
  const jobs = new Map<string, WorkflowJob>();
  const headerPattern = /^  ([a-z0-9-]+):\s*$/gm;
  const headers = [...jobsSection.matchAll(headerPattern)];

  for (let index = 0; index < headers.length; index++) {
    const current = headers[index];
    const id = current[1];
    const start = (current.index ?? 0) + current[0].length;
    const end = headers[index + 1]?.index ?? jobsSection.length;
    const body = jobsSection.slice(start, end);
    const ifMatch = /^    if:\s*(.+)$/m.exec(body);
    const needsMatch = /^    needs:\s*(.+)$/m.exec(body);
    jobs.set(id, {
      id,
      body,
      condition: ifMatch?.[1]?.trim() ?? null,
      needs: needsMatch?.[1]?.trim() ?? null,
    });
  }

  return jobs;
}

describe("CI 工作流分级并行配置", () => {
  const ciWorkflow = readRepoFile(".github/workflows/ci.yml");
  const setupPlaywrightAction = readRepoFile(".github/actions/setup-playwright/action.yml");
  const allRunner = readRepoFile("tests/all.runner.sh");
  const packageJson = JSON.parse(readRepoFile("package.json")) as {
    scripts: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const onSection = extractTopLevelSection(ciWorkflow, "on");
  const jobs = parseWorkflowJobs(ciWorkflow);

  test("触发器覆盖普通分支推送与 PR，且静态检查脚本包含 tsc --noEmit", () => {
    expect(onSection).toMatch(/^  push:\s*$/m);
    expect(onSection).toMatch(/^  pull_request:\s*$/m);
    expect(onSection).not.toMatch(/\bbranches:/);
    expect(packageJson.scripts.check).toContain("eslint");
    expect(packageJson.scripts.check).toContain("tsc --noEmit");
    expect(packageJson.scripts.check).toContain("prisma validate");
  });

  test("普通分支推送仅触发静态检查/单测与带缓存的 @smoke E2E 快速层，不含旧栈脚本", () => {
    const quickChecks = jobs.get("quick-checks");
    const smokeE2e = jobs.get("smoke-e2e");

    expect(quickChecks).toBeDefined();
    expect(quickChecks?.condition).toBeNull();
    expect(quickChecks?.body).toContain("pnpm check");
    expect(quickChecks?.body).toContain("pnpm test");
    expect(quickChecks?.body).not.toContain("pnpm test:legacy");

    expect(smokeE2e).toBeDefined();
    expect(smokeE2e?.condition).toBeNull();
    expect(smokeE2e?.body).toContain("./.github/actions/setup-playwright");
    expect(smokeE2e?.body).toContain("chromium");
    expect(smokeE2e?.body).toContain("pnpm test:e2e");
    expect(smokeE2e?.body).toContain("@smoke");

    expect(setupPlaywrightAction).toContain("actions/cache@v4");
    expect(setupPlaywrightAction).toContain("~/.cache/ms-playwright");
    expect(setupPlaywrightAction).toContain("playwright install --with-deps");
    expect(setupPlaywrightAction).toContain("playwright install-deps");
  });

  test("PR 与 main 分支并行触发全量重型作业，无串行阻塞且已移除所有旧栈步骤", () => {
    const fullGateJobIds = [
      "database-integration",
      "public-and-cloud-e2e",
      "mobile-e2e",
      "build-and-prod-e2e",
    ];

    for (const jobId of fullGateJobIds) {
      const job = jobs.get(jobId);
      expect(job, `缺少全量作业 ${jobId}`).toBeDefined();
      expect(job?.condition, `${jobId} 应限定为 PR 或 main 分支`).toContain(
        "github.event_name == 'pull_request'",
      );
      expect(job?.condition, `${jobId} 应限定为 PR 或 main 分支`).toContain(
        "github.ref == 'refs/heads/main'",
      );
      expect(job?.needs, `${jobId} 应并行执行而不串行等待其他作业`).toBeNull();
    }

    const dbJob = jobs.get("database-integration")!;
    expect(dbJob.body).toContain("pnpm test tests/integration");
    expect(dbJob.body).not.toContain("tests/article-search.http.integration.mjs");

    const publicJob = jobs.get("public-and-cloud-e2e")!;
    expect(publicJob.body).toContain("./.github/actions/setup-playwright");
    expect(publicJob.body).toContain(
      'PLAYWRIGHT_SKIP_WEBSERVER=1 PLAYWRIGHT_WORKERS=1 pnpm test:e2e -- --grep-invert "@smoke|@mobile|@prod"',
    );
    expect(publicJob.body).not.toContain("tests/visitors.http.test.mjs");
    expect(publicJob.body).not.toContain("tests/public-site.http.runner.mjs");
    expect(publicJob.body).not.toContain("tests/public-cloud.http.runner.mjs");

    const buildJob = jobs.get("build-and-prod-e2e")!;
    expect(buildJob.body).toContain("./.github/actions/setup-playwright");
    expect(buildJob.body).toContain("pnpm build");
    expect(buildJob.body).toContain("TEST_NEXT_COMMAND=start PLAYWRIGHT_SKIP_WEBSERVER=1 pnpm test:e2e tests/e2e/articles.spec.ts");
    expect(buildJob.body).toContain("PLAYWRIGHT_SKIP_WEBSERVER=1 pnpm test:e2e tests/e2e/media-upload.spec.ts");
    expect(buildJob.body).toContain("actions/upload-artifact@v4");
    expect(buildJob.body).toContain("playwright-report/");
    expect(buildJob.body).not.toContain("tests/articles.http.runner.mjs");
    expect(buildJob.body).not.toContain("tests/media.http.integration.mjs");

    expect(ciWorkflow).not.toMatch(/test:legacy|public-site\.http|public-cloud\.http|public-http-suites|register-paths|过渡期/);
  });

  test("此前漏接的后台移动端与作品移动端套件正式纳入全量门禁并安装 Chromium 与 WebKit", () => {
    const mobileJob = jobs.get("mobile-e2e");
    expect(mobileJob).toBeDefined();
    expect(mobileJob?.body).toContain("./.github/actions/setup-playwright");
    expect(mobileJob?.body).toContain("chromium");
    expect(mobileJob?.body).toContain("webkit");
    expect(mobileJob?.body).toContain("pnpm test:e2e -- --grep @mobile");
    expect(mobileJob?.body).not.toContain("tests/admin-mobile.http.integration.mjs");
    expect(mobileJob?.body).not.toContain("tests/projects-mobile.http.runner.mjs");
  });

  test("依赖、脚本、全量验收脚本与测试目录已彻底清理旧测试栈遗留并保留沙箱夹具", () => {
    expect(packageJson.scripts["test:legacy"]).toBeUndefined();
    expect(packageJson.scripts["test:public-fixture"]).toBe("node tests/public-fixture.server.mjs");
    expect(packageJson.devDependencies?.["@playwright/test"]).toBeDefined();
    expect(packageJson.devDependencies?.vitest).toBeDefined();
    expect(packageJson.devDependencies?.playwright).toBeUndefined();

    expect(allRunner).toContain("pnpm check");
    expect(allRunner).toContain("pnpm test");
    expect(allRunner).toContain("pnpm test tests/integration");
    expect(allRunner).toContain("pnpm test:e2e");
    expect(allRunner).toContain("pnpm build");
    expect(allRunner).toContain("TEST_NEXT_COMMAND=start PLAYWRIGHT_SKIP_WEBSERVER=1 pnpm test:e2e tests/e2e/articles.spec.ts");
    expect(allRunner).not.toMatch(/test:legacy|public-site\.http|public-cloud\.http|public-http-suites|register-paths/);

    const removedLegacyFiles = [
      "tests/public-site.http.test.mjs",
      "tests/public-site.http.runner.mjs",
      "tests/public-cloud.http.runner.mjs",
      "tests/public-http-suites.mjs",
      "tests/register-paths.mjs",
    ];
    for (const file of removedLegacyFiles) {
      expect(existsSync(resolve(root, file)), `旧测试遗留文件未清理：${file}`).toBe(false);
    }
    expect(existsSync(resolve(root, "tests/public-fixture.server.mjs"))).toBe(true);
  });
});
