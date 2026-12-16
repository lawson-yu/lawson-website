## Agent skills

### Issue tracker

问题和需求使用 GitHub Issues 跟踪；操作前阅读[问题跟踪](docs/agents/issue-tracker.md)。

### Triage labels

分诊时使用项目的五种默认标签；参阅[分诊标签](docs/agents/triage-labels.md)。

### Domain docs

领域文档采用单上下文布局；探索代码或处理领域术语时阅读[领域文档指引](docs/agents/domain.md)。

### Testing

- 非琐碎代码改动前，先阅读 [docs/testing-strategy.md](docs/testing-strategy.md) 并遵循其中的测试分层边界、单层覆盖原则与豁免清单。
- 需要做变更测试选型、策略更新或清理冗余测试时，调用 `testing-strategy` skill；具体红绿循环交由 `tdd` skill 执行。

### Code & UI conventions

- 目录落位见 [README.md](README.md#目录约定)（单页组件放 `_components/`，跨页组件放 `src/components/`，数据访问与 Server Actions 放 `src/server/`）。
- 组件默认使用 Server Component，仅在需要浏览器 API、动画或交互时加 `"use client"`；样式优先 Tailwind，复杂联动与动效放就近 SCSS Module；后台主题变量限定在 `body.admin-theme`，并确保挂载到 `body` 的弹层可继承且不影响公开页。

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
