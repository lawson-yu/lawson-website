# DevTools CLI 交互定位

以下命令已对照项目锁定的 `chrome-devtools-mcp` 1.16.0 帮助。升级后先查询对应子命令的 `--help`。每条命令复用本次 `--sessionId`，让并行任务的浏览器状态各自独立。

```bash
PERF_SESSION_ID=$(uuidgen)
pnpm perf:devtools start --sessionId "$PERF_SESSION_ID" --headless --isolated --workspace "$PWD" --usageStatistics=false --performanceCrux=false --idleTimeout=10m
pnpm perf:devtools new_page http://127.0.0.1:3101/zh --sessionId "$PERF_SESSION_ID"
```

从返回结果取得目标页 ID。下例假设 ID 为 `1`，操作时替换成实际值。

```bash
pnpm perf:devtools performance_start_trace 1 --reload=false --autoStop=false --sessionId "$PERF_SESSION_ID"
```

随后用 `take_snapshot` 获取目标元素，再调用 `click`、`fill` 等命令复现用户反馈的操作。按需查询 `pnpm perf:devtools click --help`，避免将整份命令目录放进上下文。

```bash
PERF_TRACE_DIR="reports/performance/trace-$PERF_SESSION_ID"
mkdir -p "$PERF_TRACE_DIR"
pnpm --silent perf:devtools performance_stop_trace 1 --filePath "$PERF_TRACE_DIR/trace.json.gz" --sessionId "$PERF_SESSION_ID" > "$PERF_TRACE_DIR/result.txt"
rg '^URL:|^## insight set|^  - (LCP|INP|CLS):|^  - insight name:' "$PERF_TRACE_DIR/result.txt"
```

停止录制的完整输出保存在 `result.txt`，先提取指标和洞察名称，再按需读取相邻说明。选择相关 insight set 和 insight name，使用 `performance_analyze_insight <pageId> <insightSetId> <insightName>` 深入查看。调用 `get_network_request` 或源码读取时只取相关项，完整 trace 留在磁盘。

结束后关闭本次会话。

```bash
pnpm perf:devtools stop --sessionId "$PERF_SESSION_ID"
```
