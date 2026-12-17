import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";

export function parseAuditArgs(args) {
  const { values, positionals } = parseArgs({
    args: args[0] === "--" ? args.slice(1) : args,
    allowPositionals: true,
    options: {
      device: { type: "string", default: "mobile" },
      "output-dir": { type: "string", default: "reports/performance" },
      help: { type: "boolean", default: false },
    },
  });
  if (!values.help) {
    if (positionals.length !== 1) throw new Error("请提供一个待审计的 HTTP 或 HTTPS 地址。");
    let url;
    try {
      url = new URL(positionals[0]);
    } catch {
      throw new Error("待审计地址必须是有效的 HTTP 或 HTTPS URL。");
    }
    if (!["http:", "https:"].includes(url.protocol)) throw new Error("只支持 HTTP 或 HTTPS 地址。");
    if (!["mobile", "desktop"].includes(values.device)) throw new Error("设备只能选择 mobile 或 desktop。");
    if (!values["output-dir"].trim()) throw new Error("报告目录不能为空。");
  }
  return { url: positionals[0], device: values.device, outputDir: values["output-dir"], help: values.help };
}

export async function checkTargetReachable(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    await response.body?.cancel();
  } catch (error) {
    const reason = error.cause?.code ?? error.name;
    throw new Error(`无法访问 ${url}。请确认站点已启动，并使用启动日志中的实际地址和端口重试。连接原因：${reason}`);
  }
}

export function summarizeReport(report) {
  const performance = report?.categories?.performance;
  if (report?.runtimeError) throw new Error(`审计失败：${report.runtimeError.message ?? report.runtimeError.code}`);
  if (!Number.isFinite(performance?.score) || performance.score < 0 || performance.score > 1 ||
      !Array.isArray(performance.auditRefs) || !report.audits || !report.configSettings) {
    throw new Error("报告缺少有效的性能计分或审计数据。");
  }
  const errors = Object.values(report.audits).filter((audit) => audit?.scoreDisplayMode === "error");
  if (errors.length) throw new Error(`审计未完整完成：${errors.slice(0, 5).map((audit) => audit.id).join("、")}`);
  const metrics = Object.fromEntries([
    ["LCP", "largest-contentful-paint", "ms"],
    ["CLS", "cumulative-layout-shift", "无量纲"],
    ["TBT", "total-blocking-time", "ms"],
    ["FCP", "first-contentful-paint", "ms"],
    ["SpeedIndex", "speed-index", "ms"],
  ].map(([name, id, unit]) => {
    const value = report.audits[id]?.numericValue;
    return [name, { value: Number.isFinite(value) ? value : null, unit }];
  }));
  const missingMetrics = Object.keys(metrics).filter((name) => metrics[name].value === null);
  const diagnostics = performance.auditRefs
    .filter((ref) => ref.group === "insights" || ref.group === "diagnostics")
    .map((ref) => report.audits[ref.id])
    .filter((audit) => audit && typeof audit.score === "number" && audit.score < 1)
    .map((audit) => ({
      id: audit.id,
      title: audit.title,
      score: audit.score,
      displayValue: audit.displayValue ?? "",
      savingsMs: Math.max(0, audit.details?.overallSavingsMs ?? 0,
        ...["LCP", "FCP", "TBT", "INP"].map((name) => audit.metricSavings?.[name] ?? 0)),
      savingsBytes: audit.details?.overallSavingsBytes ?? audit.details?.debugData?.wastedBytes ?? 0,
    }))
    .sort((left, right) => right.savingsMs - left.savingsMs || right.savingsBytes - left.savingsBytes)
    .slice(0, 5);
  return {
    lighthouseVersion: report.lighthouseVersion,
    fetchTime: report.fetchTime,
    requestedUrl: report.requestedUrl,
    finalUrl: report.finalDisplayedUrl ?? report.finalUrl,
    device: report.configSettings.formFactor,
    throttlingMethod: report.configSettings.throttlingMethod,
    throttling: report.configSettings.throttling,
    performanceScore: Math.round(performance.score * 100),
    metrics,
    diagnostics,
    warnings: [
      "本次为页面加载实验室测量，INP 需要实际交互或真实访客数据。",
      ...(missingMetrics.length ? [`缺少有效指标：${missingMetrics.join("、")}`] : []),
      ...(report.runWarnings ?? []).map((warning) => String(warning).slice(0, 300)),
    ].slice(0, 5),
  };
}

async function main() {
  const options = parseAuditArgs(process.argv.slice(2));
  if (options.help) {
    console.log(`用法：pnpm perf:audit <URL> [--device mobile|desktop] [--output-dir <目录>]

默认测量移动端，仅运行性能审计。需要本机已安装 Chrome。
每次测量在 reports/performance 下创建独立目录，保存 report.json、report.html 与 summary.json。
终端只打印指标和最多 5 条诊断。传入 --output-dir 可指定保存目录。
应对生产构建或线上地址测量，比较时使用相同设备、网络和页面状态。`);
    return;
  }
  await checkTargetReachable(options.url);
  const outputRoot = resolve(options.outputDir);
  await mkdir(outputRoot, { recursive: true });
  const prefix = new Date().toISOString().replace(/[:.]/g, "-");
  const directory = await mkdtemp(join(outputRoot, `${prefix}-`));
  const outputPrefix = join(directory, "audit");
  const args = [
    fileURLToPath(import.meta.resolve("lighthouse/cli/index.js")),
    options.url,
    "--only-categories=performance",
    "--locale=zh",
    "--quiet",
    "--chrome-flags=--headless",
    "--output=json",
    "--output=html",
    `--output-path=${outputPrefix}`,
  ];
  if (options.device === "desktop") args.push("--preset=desktop");
  try {
    await promisify(execFile)(process.execPath, args, { timeout: 240_000, maxBuffer: 1024 * 1024 });
    const reports = {
      json: join(directory, "report.json"),
      html: join(directory, "report.html"),
      summary: join(directory, "summary.json"),
    };
    await rename(`${outputPrefix}.report.json`, reports.json);
    await rename(`${outputPrefix}.report.html`, reports.html);
    const report = JSON.parse(await readFile(reports.json, "utf8"));
    const summary = { ...summarizeReport(report), reports };
    const content = `${JSON.stringify(summary, null, 2)}\n`;
    await writeFile(reports.summary, content);
    process.stdout.write(content);
  } catch (error) {
    if (error.stderr) await writeFile(join(directory, "lighthouse-error.log"), error.stderr);
    throw new Error(`性能审计失败，已产生的文件保留在 ${directory}。${error.stderr?.slice(0, 600) ?? error.message}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
