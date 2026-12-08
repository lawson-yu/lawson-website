## Agent skills

### Issue tracker

问题和需求使用 GitHub Issues 跟踪；操作前阅读[问题跟踪](docs/agents/issue-tracker.md)。

### Triage labels

分诊时使用项目的五种默认标签；参阅[分诊标签](docs/agents/triage-labels.md)。

### Domain docs

领域文档采用单上下文布局；探索代码或处理领域术语时阅读[领域文档指引](docs/agents/domain.md)。

### Testing

修改代码、修复缺陷、新增功能或执行测试前，阅读[测试技能](.agents/skills/testing/SKILL.md)（架构与门禁策略见[测试策略](docs/testing.md)）。

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
