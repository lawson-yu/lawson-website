---
name: testing
description: 修改代码、修复缺陷、新增功能或提交前运行与编写测试时使用。提供四层测试边界、改动范围到命令的映射矩阵、补测试门槛、组件单测禁区及数据库与浏览器排障。
---

# 项目测试规程

所有新测试与回归测试一律写入新栈（`tests/unit/`、`tests/integration/`、`tests/e2e/`），不再向旧 `tests/*.mjs` 增补用例。领域术语遵循 [词汇表](../../../GLOSSARY.md)，架构决策与迁移阶段见 [测试策略](../../../docs/testing.md)。

顶层命令默认单次非交互退出，不会阻塞在 watch 模式：
- `pnpm test` 不传路径时仅运行 `tests/unit/`；运行数据库集成测试需显式传入 `tests/integration`。
- `pnpm test:e2e` 通过 `tests/playwright.runner.mjs` 自动剥离 `pnpm` 透传的首个 `--`，可直接执行 `pnpm test:e2e -- --grep @smoke` 或传入单个 `.spec.ts` 路径。

## 测试分层与视觉验收边界

| 层级 | 位置 | 运行环境 | 测什么 |
| --- | --- | --- | --- |
| **静态门禁** | 全仓 + `prisma/schema.prisma` | `pnpm check` | ESLint、`tsc --noEmit`、Prisma Schema 校验 |
| **单元测试** | `tests/unit/*.test.ts` | Vitest (`node`) | `src/lib/`、`src/i18n/`、配置声明与纯规则转换 |
| **组件单测** | `tests/unit/components/**/*.test.tsx` | Vitest (`happy-dom` + RTL) | 具备复杂客户端交互状态的 `"use client"` 组件（后台表单、筛选、分页、弹层） |
| **数据库集成** | `tests/integration/**/*.test.ts` | Vitest (`node`, 串行) | 临时 Docker PostgreSQL 下的迁移、seed、备份恢复与 `src/server/` 状态流转 |
| **端到端 E2E** | `tests/e2e/**/*.spec.ts` | `@playwright/test` (Chromium) | 跨页路由、中英文界面语言切换、正文语言收录、鉴权、发布/撤下、媒体、点云降级（`@cloud`）与移动端（`@mobile`） |
| **视觉验收** | 隔离沙箱站点 | `pnpm test:public-fixture` + `ego-browser` | 纯间距、配色、排版与滚动动效观感，不写脆弱像素或样式断言 |

## 改动范围到命令的映射矩阵

按实际改动范围选择最小完备集合执行；过渡期内涉及尚未迁出旧测试的模块时，补跑对应旧命令保证零漏测：

| 改动范围 | 必跑新栈命令 | 过渡期旧栈补充（若对应套件尚未迁出） |
| --- | --- | --- |
| 文档、注释、Agent 规范或 CI 配置 | `pnpm check` + 受影响声明单测（如 `pnpm test tests/unit/testing-docs.test.ts`） | 涉及部署/配置校验时加跑 `pnpm test:legacy` |
| `src/lib/`、`src/i18n/`、`src/messages/` 等纯规则 | `pnpm check` + `pnpm test <对应测试文件>` | 若对应模块仍在旧套件中，加跑 `pnpm test:legacy` |
| `src/components/admin/` 等 `"use client"` 交互组件 | `pnpm check` + `pnpm test tests/unit/components/` | 涉及关键表单提交流程时加跑 `pnpm test:e2e -- --grep @smoke` |
| `prisma/`、`src/server/` 数据库读写与生命周期 | `pnpm check` + `pnpm test tests/integration` | `SKIP_ARTICLES_HTTP=1 node --test tests/database.integration.mjs tests/visitors.integration.mjs`，按需补跑 `tests/visitors.http.test.mjs` / `tests/article-search.http.integration.mjs` |
| 文章发布、媒体上传或构建相关链路 | `pnpm check` + `pnpm build` + `TEST_NEXT_COMMAND=start PLAYWRIGHT_SKIP_WEBSERVER=1 pnpm test:e2e tests/e2e/articles.spec.ts` | `node --test tests/media.http.integration.mjs` |
| 公开站跨页流程、鉴权、双语或 3D 点云降级 | `pnpm check` + `pnpm test:e2e -- --grep @smoke` | 公开站全流程跑 `node tests/public-site.http.runner.mjs`；涉及点云降级跑 `node tests/public-cloud.http.runner.mjs` |
| 移动端交互与响应式适配 | `pnpm check` + `pnpm test:e2e -- --grep @mobile` | `node --test tests/admin-mobile.http.integration.mjs`、`node --test tests/projects-mobile.http.mjs` |
| 纯视觉样式（SCSS/CSS/布局观感） | `pnpm check` + `pnpm test:public-fixture`（`ego-browser` 验收） | 按需补跑 `pnpm test:e2e -- --grep @smoke` |
| 合并前或跨多域大型改动 | `pnpm test:all` | 已包含在 `tests/all.runner.sh` 中 |

## 补测试门槛与编写标准

1. **缺陷修复必须先红后绿**：先在对应新栈分层写出可稳定复现缺陷的回归测试并确认失败，再修改业务代码直到测试通过。
2. **新增功能按受影响边界补测**：
   - 纯规则或 URL/SEO/过滤逻辑 → 补 `tests/unit/*.test.ts`。
   - 有状态客户端交互 → 补 `tests/unit/components/*.test.tsx`。
   - 涉及 Schema 约束、文章/作品/精选内容状态流转或访客记录 → 补 `tests/integration/*.test.ts`。
   - 涉及访客账号与站长账号鉴权、文章发布与撤下、搜索阅读、媒体上传、点云降级或移动端关键交互 → 补 `tests/e2e/*.spec.ts` 并合理标注 `@smoke` / `@cloud` / `@mobile`。
3. **只断言外部可观测行为**：
   - 组件单测使用 `@testing-library/user-event` 与语义化查询（`getByRole`、`getByLabelText`、`getByText`）验证用户可见的状态变化。
   - 预期值来自独立规格或明确字面量，禁止在断言中复用被测实现逻辑重新计算。

## 组件单测禁区

严格把关 `happy-dom` 组件单测边界；以下场景**严禁**通过 mock 强行塞进组件单测，应交由对应真实层覆盖：

- **异步 Server Components 与直接数据获取**：不 mock `src/server/` 或 Prisma 在组件单测里拼装假异步结果，改由 `tests/integration/` 或 E2E 验证。
- **真实路由跳转与服务端重定向**：不 mock `next/navigation` 的完整路由语义来假装验证多页跳转或语言切换，改由 Playwright E2E 验证。
- **全局布局响应式断行与视口适配**：`happy-dom` 不具备真实排版引擎，布局折行与移动端抽屉交互交由 Playwright `@mobile` 或 `ego-browser`。
- **WebGL 点云管线、Three.js 上下文丢失与慢加载降级**：不伪造 WebGL 上下文，交由 `@cloud` Playwright E2E 验证。
- **第三方云存储（COS）上传与生产构建产物差异**：交由生产构建后的媒体集成测试验证。

## 数据库与浏览器排障

- **临时 PostgreSQL 连接失败**：确认本地 Docker daemon 正在运行，且测试进程可通过 `127.0.0.1` 访问 Compose 映射端口；在 macOS 上复现 Ubuntu CI 问题时，应在同一 Linux 虚拟机内同时运行 Node 与 Docker。
- **Playwright 被强杀后容器残留**：`playwright.config.ts` 依赖 `SIGTERM` 优雅关闭 `public-fixture.server.mjs` 并清理临时数据库；若曾用 `SIGKILL` 中断导致残留，运行 `docker ps --filter name=lawson-ego-` 排查并使用 `docker compose -p <项目名> down -v` 清理。
- **`Another next dev server is already running` 锁冲突**：同一工作树中的 `next dev` 即使端口不同也会争用 `.next/dev/lock`。测试通过 `tests/isolated-next-project.mjs` 复制隔离工作目录并设置 `TEST_NEXT_DIST_DIR` 规避；手动调试时勿在正运行 `pnpm dev` 的目录内再启动另一个 `next dev`。
- **生产模式集成测试读到旧构建产物**：`tests/media.http.integration.mjs` 与 `TEST_NEXT_COMMAND=start` 下的 `tests/e2e/articles.spec.ts` 直接启动 `.next` 生产产物。改动源码后复跑前需先 `pnpm build`，或使用默认开发模式运行 `pnpm test:e2e tests/e2e/articles.spec.ts`。
- **浏览器可执行文件缺失**：首次或升级 `@playwright/test` 后运行 `pnpm exec playwright install chromium`。
