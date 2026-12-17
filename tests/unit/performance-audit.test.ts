import { once } from "node:events";
import { createServer } from "node:http";
import { describe, expect, test } from "vitest";
import { checkTargetReachable, parseAuditArgs, summarizeReport } from "../../scripts/performance-audit.mjs";

// 字段参照 Lighthouse LHR 类型，数值是固定样例，不依赖计分算法。
function reportFixture() {
  return {
    lighthouseVersion: "13.8.0",
    fetchTime: "2026-12-17T07:00:00.000Z",
    requestedUrl: "https://example.com/zh",
    finalDisplayedUrl: "https://example.com/zh/",
    configSettings: { formFactor: "mobile", throttlingMethod: "simulate", throttling: { cpuSlowdownMultiplier: 4 } },
    categories: { performance: { score: 0.74, auditRefs: [
      { id: "largest-contentful-paint", group: "metrics" },
      { id: "render-blocking-insight", group: "insights" },
      { id: "unused-javascript", group: "diagnostics" },
    ] } },
    audits: {
      "largest-contentful-paint": { id: "largest-contentful-paint", title: "最大内容绘制", score: 0.5, numericValue: 3200, numericUnit: "millisecond" },
      "cumulative-layout-shift": { id: "cumulative-layout-shift", score: 1, numericValue: 0.04, numericUnit: "unitless" },
      "total-blocking-time": { id: "total-blocking-time", score: 0.5, numericValue: 280, numericUnit: "millisecond" },
      "first-contentful-paint": { id: "first-contentful-paint", score: 0.8, numericValue: 1800, numericUnit: "millisecond" },
      "speed-index": { id: "speed-index", score: 0.9, numericValue: 2500, numericUnit: "millisecond" },
      "render-blocking-insight": { id: "render-blocking-insight", title: "阻塞渲染的请求", score: 0, scoreDisplayMode: "metricSavings", displayValue: "预计可节省 900 毫秒", metricSavings: { LCP: 900, FCP: 500 }, details: { type: "table", items: [{ url: "https://example.com/huge.css" }] } },
      "unused-javascript": { id: "unused-javascript", title: "减少未使用的 JavaScript", score: 0, scoreDisplayMode: "numeric", displayValue: "预计可节省 150 KiB", details: { type: "opportunity", overallSavingsMs: 400, overallSavingsBytes: 153600, items: [] } },
    },
    runWarnings: [],
  };
}

describe("性能审计参数", () => {
  test("接受 HTTP 地址，默认使用移动端与本地报告目录", () => {
    expect(parseAuditArgs(["http://localhost:3000/zh"])).toEqual({
      url: "http://localhost:3000/zh",
      device: "mobile",
      outputDir: "reports/performance",
      help: false,
    });
  });

  test("接受桌面端、指定目录与 pnpm 透传分隔符", () => {
    expect(parseAuditArgs(["--", "https://example.com/zh", "--device", "desktop", "--output-dir", "tmp/reports"])).toEqual({
      url: "https://example.com/zh",
      device: "desktop",
      outputDir: "tmp/reports",
      help: false,
    });
  });

  test.each([
    [],
    ["file:///tmp/index.html"],
    ["不是网址"],
    ["https://example.com", "https://other.example.com"],
    ["https://example.com", "--device", "tablet"],
    ["https://example.com", "--output-dir", ""],
    ["https://example.com", "--unknown"],
  ])("拒绝非法参数 %j", (...args: string[]) => {
    expect(() => parseAuditArgs(args)).toThrow();
  });

  test("帮助命令无需 URL", () => {
    expect(parseAuditArgs(["--help"]).help).toBe(true);
  });
});

describe("性能审计地址检查", () => {
  test("服务正常响应时允许继续采集", async () => {
    const server = createServer((_request, response) => response.end("ready"));
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("测试服务未取得端口");
      await expect(checkTargetReachable(`http://127.0.0.1:${address.port}/zh`)).resolves.toBeUndefined();
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  });

  test("服务未启动时，提示具体地址和检查启动端口", async () => {
    const server = createServer();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("测试服务未取得端口");
    const url = `http://127.0.0.1:${address.port}/zh`;
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await expect(checkTargetReachable(url)).rejects.toThrow(`无法访问 ${url}`);
    await expect(checkTargetReachable(url)).rejects.toThrow(/启动.*端口/);
  });
});

describe("性能审计精简报告", () => {
  test("保留测试条件、指标与优先诊断，省略完整资源详情", () => {
    const result = summarizeReport(reportFixture());
    expect(result).toMatchObject({
      lighthouseVersion: "13.8.0",
      fetchTime: "2026-12-17T07:00:00.000Z",
      requestedUrl: "https://example.com/zh",
      finalUrl: "https://example.com/zh/",
      device: "mobile",
      throttlingMethod: "simulate",
      throttling: { cpuSlowdownMultiplier: 4 },
      performanceScore: 74,
      metrics: { LCP: { value: 3200, unit: "ms" }, CLS: { value: 0.04, unit: "无量纲" }, TBT: { value: 280, unit: "ms" }, FCP: { value: 1800, unit: "ms" }, SpeedIndex: { value: 2500, unit: "ms" } },
    });
    expect(result.diagnostics).toEqual([
      { id: "render-blocking-insight", title: "阻塞渲染的请求", score: 0, displayValue: "预计可节省 900 毫秒", savingsMs: 900, savingsBytes: 0 },
      { id: "unused-javascript", title: "减少未使用的 JavaScript", score: 0, displayValue: "预计可节省 150 KiB", savingsMs: 400, savingsBytes: 153600 },
    ]);
    expect(JSON.stringify(result)).not.toContain("huge.css");
  });

  test("按节省时间和流量排序，仅保留前五个性能问题", () => {
    const base = reportFixture();
    const additionalAudits = Object.fromEntries(["a", "b", "c", "d", "e", "f"].map((id, index) => [id, {
      id, title: id, score: 0, details: { overallSavingsMs: 5000, overallSavingsBytes: index * 1024 },
    }]));
    const result = summarizeReport({ ...base,
      categories: { performance: { score: 0.74, auditRefs: [
        ...base.categories.performance.auditRefs,
        ...Object.keys(additionalAudits).map((id) => ({ id, group: "insights" })),
        { id: "passed", group: "insights" }, { id: "manual", group: "diagnostics" },
      ] } },
      audits: { ...base.audits, ...additionalAudits,
        passed: { id: "passed", title: "已通过", score: 1, details: { overallSavingsMs: 9999 } },
        manual: { id: "manual", title: "人工检查", score: null, details: { overallSavingsMs: 9999 } },
        unrelated: { id: "unrelated", title: "其他类别", score: 0, details: { overallSavingsMs: 9999 } },
      },
    });
    expect(result.diagnostics.map((item: { id: string }) => item.id)).toEqual(["f", "e", "d", "c", "b"]);
  });

  test("读取图片传送诊断的实际节省字节，并据此排序", () => {
    const base = reportFixture();
    const result = summarizeReport({ ...base,
      categories: { performance: { score: 0.74, auditRefs: [
        { id: "smaller-saving", group: "insights" },
        { id: "image-delivery-insight", group: "insights" },
      ] } },
      audits: {
        "smaller-saving": { id: "smaller-saving", title: "较小流量优化", score: 0.5, details: { overallSavingsBytes: 1536 } },
        "image-delivery-insight": {
          id: "image-delivery-insight", title: "改进图片传送", score: 0.5,
          scoreDisplayMode: "metricSavings", numericValue: 212008, numericUnit: "byte",
          displayValue: "预计节省207KiB", metricSavings: { FCP: 0, LCP: 0 },
          details: { type: "table", debugData: { type: "debugdata", wastedBytes: 212008 }, items: [] },
        },
      },
    });
    expect(result.diagnostics.map((item: { id: string }) => item.id)).toEqual(["image-delivery-insight", "smaller-saving"]);
    expect(result.diagnostics[0].savingsBytes).toBe(212008);
  });

  test("隐藏分组的旧交互指标不进入问题摘要", () => {
    const base = reportFixture();
    const result = summarizeReport({ ...base,
      categories: { performance: { score: 0.74, auditRefs: [
        ...base.categories.performance.auditRefs,
        { id: "interactive", group: "hidden" },
        { id: "max-potential-fid", group: "hidden" },
      ] } },
      audits: { ...base.audits,
        interactive: { id: "interactive", title: "可交互时间", score: 0, details: { overallSavingsMs: 99999 } },
        "max-potential-fid": { id: "max-potential-fid", title: "最大潜在首次输入延迟", score: 0, details: { overallSavingsMs: 99998 } },
      },
    });
    expect(result.diagnostics.map((item: { id: string }) => item.id)).toEqual(["render-blocking-insight", "unused-javascript"]);
  });

  test.each([
    null,
    {},
    { ...reportFixture(), runtimeError: { code: "NO_FCP", message: "页面没有绘制内容" } },
    { ...reportFixture(), categories: { performance: { score: null, auditRefs: [] } } },
    { ...reportFixture(), categories: { performance: { score: 1.2, auditRefs: [] } } },
    { ...reportFixture(), audits: { failed: { id: "failed", score: null, scoreDisplayMode: "error", errorMessage: "连接中断" } } },
  ])("拒绝无法完成有效审计的报告 %#", (report) => {
    expect(() => summarizeReport(report)).toThrow(/审计|报告/);
  });

  test("缺失或非有限指标明确返回空值并提示，上游警告保持有界", () => {
    const base = reportFixture();
    const result = summarizeReport({ ...base,
      audits: { ...base.audits,
        "largest-contentful-paint": { ...base.audits["largest-contentful-paint"], numericValue: Infinity },
        "total-blocking-time": undefined,
      },
      runWarnings: Array.from({ length: 10 }, (_, index) => `上游警告${index}`),
    });
    expect(result.metrics.LCP).toEqual({ value: null, unit: "ms" });
    expect(result.metrics.TBT).toEqual({ value: null, unit: "ms" });
    expect(result.warnings.join(" ")).toMatch(/LCP.*TBT/);
    expect(result.warnings).toHaveLength(5);
  });
});
