import { readFileSync } from "node:fs";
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
  const packageJson = JSON.parse(readRepoFile("package.json")) as {
    scripts: Record<string, string>;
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

  test("普通分支推送仅触发静态检查/单测与带缓存的 @smoke E2E 快速层", () => {
    const quickChecks = jobs.get("quick-checks");
    const smokeE2e = jobs.get("smoke-e2e");

    expect(quickChecks).toBeDefined();
    expect(quickChecks?.condition).toBeNull();
    expect(quickChecks?.body).toContain("pnpm check");
    expect(quickChecks?.body).toContain("pnpm test");
    expect(quickChecks?.body).toContain("pnpm test:legacy");

    expect(smokeE2e).toBeDefined();
    expect(smokeE2e?.condition).toBeNull();
    expect(smokeE2e?.body).toContain("actions/cache@v4");
    expect(smokeE2e?.body).toContain("~/.cache/ms-playwright");
    expect(smokeE2e?.body).toContain("chromium");
    expect(smokeE2e?.body).toContain("pnpm test:e2e");
    expect(smokeE2e?.body).toContain("@smoke");
  });

  test("PR 与 main 分支并行触发全量重型作业，无串行阻塞并保留过渡期旧测试", () => {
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
    expect(publicJob.body).toContain("actions/cache@v4");
    expect(publicJob.body).toContain("~/.cache/ms-playwright");
    expect(publicJob.body).toContain("pnpm test:e2e -- --grep-invert @mobile");
    expect(publicJob.body).not.toContain("tests/visitors.http.test.mjs");
    expect(publicJob.body).toContain("tests/public-site.http.runner.mjs");
    expect(publicJob.body).toContain("tests/public-cloud.http.runner.mjs");

    const buildJob = jobs.get("build-and-prod-e2e")!;
    expect(buildJob.body).toContain("actions/cache@v4");
    expect(buildJob.body).toContain("~/.cache/ms-playwright");
    expect(buildJob.body).toContain("pnpm build");
    expect(buildJob.body).toContain("TEST_NEXT_COMMAND=start");
    expect(buildJob.body).toContain("pnpm test:e2e tests/e2e/articles.spec.ts");
    expect(buildJob.body).toContain("pnpm test:e2e tests/e2e/media-upload.spec.ts");
    expect(buildJob.body).not.toContain("tests/articles.http.runner.mjs");
    expect(buildJob.body).not.toContain("tests/media.http.integration.mjs");
  });

  test("此前漏接的后台移动端与作品移动端套件正式纳入全量门禁并安装 Chromium 与 WebKit", () => {
    const mobileJob = jobs.get("mobile-e2e");
    expect(mobileJob).toBeDefined();
    expect(mobileJob?.body).toContain("actions/cache@v4");
    expect(mobileJob?.body).toContain("~/.cache/ms-playwright");
    expect(mobileJob?.body).toContain("chromium");
    expect(mobileJob?.body).toContain("webkit");
    expect(mobileJob?.body).toContain("pnpm test:e2e -- --grep @mobile");
    expect(mobileJob?.body).not.toContain("tests/admin-mobile.http.integration.mjs");
    expect(mobileJob?.body).not.toContain("tests/projects-mobile.http.runner.mjs");
  });
});
