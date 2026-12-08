# 测试策略与 CI 分级门禁

本文档落实 [ADR 0008：测试体系采用 Vitest 与 @playwright/test 渐进迁移，CI 按分支分级并行](adr/0008-testing-architecture-and-ci-tiers.md)，定义仓库当前的纯 Vitest 与 `@playwright/test` 自动化测试分层、质量准则、顶层命令接口与 CI 分级并行门禁。

AI Agent 在日常开发、缺陷修复与提交前验证时的具体执行规程、改动映射矩阵与排障步骤，见 [测试 Skill](../.agents/skills/testing/SKILL.md)。

## 1. 测试体系全景：四层自动化 + 视觉验收

仓库采用**四层自动化测试**，并将纯视觉与动效观感保留给浏览器预览验收，避免在自动化套件中维护脆弱的像素或样式实现断言：

| 层级 | 运行器与环境 | 落盘位置 | 职责边界 |
| --- | --- | --- | --- |
| **1. 静态门禁** | `eslint` + `tsc --noEmit` + `prisma validate` | 全仓源码与 `prisma/schema.prisma` | 拦下语法、规范、类型不匹配与 Prisma Schema 契约错误 |
| **2. 单元测试** | Vitest（Node 与 `happy-dom` 多项目隔离） | `tests/unit/`（纯逻辑 `*.test.ts`；组件 `tests/unit/components/**/*.test.tsx`） | 测纯函数、领域规则、路由/SEO/配置声明，以及具备复杂客户端交互状态的 `"use client"` 组件 |
| **3. 数据库集成** | Vitest（Node 环境，串行 `fileParallelism: false`） | `tests/integration/` | 对接临时 Docker PostgreSQL 容器，验证迁移、seed、备份恢复、文章/作品内容状态流转与访客记录持久化 |
| **4. 浏览器端到端（E2E）** | `@playwright/test`（Chromium 与 WebKit） | `tests/e2e/` | 按业务域拆分并用 `@smoke`、`@cloud`、`@mobile`、`@webkit`、`@prod` 分级，验证跨页导航、双语切换、正文语言收录、鉴权、发布撤下、媒体、移动端适配与 WebGL 点云降级 |
| **视觉验收边界** | `pnpm test:public-fixture` + `ego-browser` | 隔离沙箱站点 | 验证纯视觉间距、配色、排版与滚动动效观感，不写脆弱像素断言 |

### 什么是好测试

- **只验证外部可观测行为与领域不变量**：测试应像规格说明一样描述能力，不绑定私有函数、内部状态结构或实现细节；领域术语严格遵循 [词汇表](../GLOSSARY.md)。
- **守住组件单测边界**：`happy-dom` + React Testing Library 只用于具备复杂客户端交互状态的 `"use client"` 组件（如后台表单、筛选、分页、弹层），通过语义化角色与用户操作验证可见状态；严禁为异步 Server Components、全局布局响应式断行、真实路由跳转、WebGL 点云管线或第三方云存储编造假 mock。
- **不以阻断式本地钩子换纪律**：不引入强制阻断提交的 Git hooks 或 Agent 结束拦截钩子；测试纪律由 [测试 Skill](../.agents/skills/testing/SKILL.md)、[AGENTS.md](../AGENTS.md) 入口指针与 CI 门禁共同保障。

## 2. 极简脚本入口

`package.json` 对人与 Agent 统一暴露四个核心测试脚本与一个视觉预览脚本，且测试脚本默认均以单次非交互模式运行（不进入阻塞终端的 watch 模式）：

- `pnpm check`：统一静态门禁（`eslint && tsc --noEmit && prisma validate`）。
- `pnpm test`：通过 `tests/vitest.runner.mjs` 运行 Vitest。未传目标路径时默认只跑 `tests/unit/`，避免日常改动误触发重型容器；显式传入文件路径或 `tests/integration` 时按需执行对应套件。
- `pnpm test:e2e`：通过 `tests/playwright.runner.mjs` 调用 `@playwright/test`，原生支持传入文件路径或 `-- --grep @smoke` 进行用例级过滤。
- `pnpm test:all`：运行 `tests/all.runner.sh`，串联静态检查、单元与集成测试、全量 E2E、生产构建及构建后文章链路验收。
- `pnpm test:public-fixture`：启动隔离的临时 PostgreSQL 与 Next.js 沙箱站点，用于 `ego-browser` 视觉验收。

## 3. CI 分级并行策略

CI（`.github/workflows/ci.yml`）按触发事件拆分为快速反馈层与合并门禁并行全量层：

- **普通开发分支 `push`（快测层）**：仅执行静态检查（`pnpm check`）、Vitest 单元测试与组件单测（`pnpm test`）以及带浏览器缓存的 `@smoke` 冒烟 E2E（`pnpm test:e2e -- --grep @smoke`），为频繁小步提交提供分钟级反馈。
- **`pull_request` 与 `main`（并行全量门禁）**：在快测层之外并行触发重型任务组：
  1. `database-integration`：运行 `pnpm test tests/integration`，验证迁移、seed、备份恢复与访客记录集成测试。
  2. `public-and-cloud-e2e`：运行 `PLAYWRIGHT_SKIP_WEBSERVER=1 PLAYWRIGHT_WORKERS=1 pnpm test:e2e -- --grep-invert "@smoke|@mobile|@prod"`，覆盖公开站主流程、文章与搜索、访客流程及 WebGL 点云降级（`@cloud`），并排除已由 `smoke-e2e`、`mobile-e2e` 与 `build-and-prod-e2e` 独立覆盖的套件。
  3. `mobile-e2e`：安装 Chromium 与 WebKit 并运行 `PLAYWRIGHT_SKIP_WEBSERVER=1 pnpm test:e2e -- --grep @mobile`，覆盖后台移动端与作品移动端交互。
  4. `build-and-prod-e2e`：运行 `pnpm build` 生产构建，并设置 `PLAYWRIGHT_SKIP_WEBSERVER=1` 执行自建隔离服务的生产模式文章发布（`TEST_NEXT_COMMAND=start PLAYWRIGHT_SKIP_WEBSERVER=1 pnpm test:e2e tests/e2e/articles.spec.ts`）与生产模式媒体上传（`PLAYWRIGHT_SKIP_WEBSERVER=1 pnpm test:e2e tests/e2e/media-upload.spec.ts`）验证。
