# 测试策略与四阶段渐进迁移路线

本文档落实 [ADR 0008：测试体系采用 Vitest 与 @playwright/test 渐进迁移，CI 按分支分级并行](adr/0008-testing-architecture-and-ci-tiers.md)，定义仓库的自动化测试分层、质量准则、CI 分级门禁以及从旧测试栈向新测试栈平滑演进的四阶段路线。

AI Agent 在日常开发、缺陷修复与提交前验证时的具体执行规程、改动映射矩阵与排障步骤，见 [测试 Skill](../.agents/skills/testing/SKILL.md)。

## 1. 测试体系全景：四层自动化 + 视觉验收

仓库采用**四层自动化测试**，并将纯视觉与动效观感保留给浏览器预览验收，避免在自动化套件中维护脆弱的像素或样式实现断言：

| 层级 | 运行器与环境 | 落盘位置 | 职责边界 |
| --- | --- | --- | --- |
| **1. 静态门禁** | `eslint` + `tsc --noEmit` + `prisma validate` | 全仓源码与 `prisma/schema.prisma` | 拦下语法、规范、类型不匹配与 Prisma Schema 契约错误 |
| **2. 单元测试** | Vitest（Node 与 `happy-dom` 多项目隔离） | `tests/unit/`（纯逻辑 `*.test.ts`；组件 `tests/unit/components/**/*.test.tsx`） | 测纯函数、领域规则、路由/SEO/配置声明，以及具备复杂客户端交互状态的 `"use client"` 组件 |
| **3. 数据库集成** | Vitest（Node 环境，串行 `fileParallelism: false`） | `tests/integration/` | 对接临时 Docker PostgreSQL 容器，验证迁移、seed、备份恢复、文章/作品内容状态流转与访客记录持久化 |
| **4. 浏览器端到端（E2E）** | `@playwright/test`（Chromium） | `tests/e2e/` | 按业务域拆分并用 `@smoke`、`@cloud`、`@mobile` 分级，验证跨页导航、双语切换、正文语言收录、鉴权、发布撤下、媒体与 WebGL 点云降级 |
| **视觉验收边界** | `pnpm test:public-fixture` + `ego-browser` | 隔离沙箱站点 | 验证纯视觉间距、配色、排版与滚动动效观感，不编写脆性像素断言 |

### 什么是好测试

- **只验证外部可观测行为与领域不变量**：测试应像规格说明一样描述能力，不绑定私有函数、内部状态结构或实现细节；领域术语严格遵循 [词汇表](../GLOSSARY.md)。
- **守住组件单测边界**：`happy-dom` + React Testing Library 只用于具备复杂客户端交互状态的 `"use client"` 组件（如后台表单、筛选、分页、弹层），通过语义化角色与用户操作验证可见状态；严禁为异步 Server Components、全局布局响应式断行、真实路由跳转、WebGL 点云管线或第三方云存储编造假 mock。
- **不以阻断式本地钩子换纪律**：不引入强制阻断提交的 Git hooks 或 Agent 结束拦截钩子；测试纪律由 [测试 Skill](../.agents/skills/testing/SKILL.md)、[AGENTS.md](../AGENTS.md) 入口指针与 CI 门禁共同保障。

## 2. 极简脚本入口与双轨共存

`package.json` 对人与 Agent 统一暴露四个常驻核心脚本、一个过渡期旧套件脚本与一个视觉预览脚本，且测试脚本默认均以单次非交互模式运行（不进入阻塞终端的 watch 模式）：

- `pnpm check`：统一静态门禁（`eslint && tsc --noEmit && prisma validate`）。
- `pnpm test`：通过 `tests/vitest.runner.mjs` 运行 Vitest。未传目标路径时默认只跑 `tests/unit/`，避免日常改动误触发重型容器；显式传入文件路径或 `tests/integration` 时按需执行对应套件。
- `pnpm test:e2e`：通过 `tests/playwright.runner.mjs` 调用 `@playwright/test`，原生支持传入文件路径或 `-- --grep @smoke` 进行用例级过滤。
- `pnpm test:all`：运行 `tests/all.runner.sh`，串联全量静态检查、新旧全部测试套件与生产构建验证。
- `pnpm test:legacy`（过渡期）：运行尚未迁出的 `node:test` 旧纯单元测试；待第二阶段清零后移除。
- `pnpm test:public-fixture`：启动隔离的临时 PostgreSQL 与 Next.js 沙箱站点，用于 `ego-browser` 视觉验收。

### 过渡期约束

- 自第一阶段基座落地起，**所有新增测试与回归测试一律只写在新栈**（`tests/unit/`、`tests/integration/`、`tests/e2e/`），不再向旧 `tests/*.mjs` 增补用例。
- 过渡期内新旧两套运行器在仓库内并存；每完成一批迁移并通过全部门禁后，立即删除对应的旧 `.mjs` 测试文件，防止双份维护与覆盖漂移。

## 3. CI 分级并行策略

CI（`.github/workflows/ci.yml`）按触发事件拆分为快速反馈层与合并门禁并行全量层：

- **普通开发分支 `push`（快测层）**：仅执行静态检查（`pnpm check`）、Vitest 单元测试（过渡期含剩余 `pnpm test:legacy`）与带浏览器缓存的 `@smoke` 冒烟 E2E，为频繁小步提交提供分钟级反馈。
- **`pull_request` 与 `main`（并行全量门禁）**：在快测层之外并行触发重型任务组：
  1. 数据库迁移、seed、备份恢复与访客记录集成测试。
  2. 公开站主流程、WebGL 点云降级（`@cloud`）及移动端全量浏览器套件（正式纳入后台移动端与作品移动端套件，标记 `@mobile`）。
  3. 生产构建（`pnpm build`）及构建后文章发布与媒体上传集成验证。
- 过渡期内各 CI 任务同时覆盖新栈与尚未迁完的对应旧栈用例，确保全过程零覆盖缺口。

## 4. 四阶段渐进迁移路线

为避免一次性重写约一万行旧测试阻塞业务迭代，迁移严格按以下四个阶段推进（迁移完成一项、删除一项旧文件）：

### 第一阶段：基座与规范落地

- **目标**：建立新测试基座、精简脚本接口、测试策略文档、AI Agent 测试 Skill 与 CI 分级并行。
- **范围**：
  - 安装 Vitest、`@vitejs/plugin-react`、`vite-tsconfig-paths`、`happy-dom`、React Testing Library、`@playwright/test` 并配置 `vitest.config.mts`、`playwright.config.ts`、`tests/setup.dom.ts`。
  - 落地单元测试、组件单测与 `@smoke` E2E 最小示范用例，验证三类运行环境连通。
  - 落地 `docs/testing.md`、`.agents/skills/testing/SKILL.md`、`AGENTS.md` 入口指针与声明式一致性校验。
  - 将 CI 改造为分支快测 + PR/主分支并行全量，纳入移动端浏览器套件。
- **退场/进入下一阶段标志**：`pnpm check`、`pnpm test`、`pnpm test:e2e -- --grep @smoke` 与分层 CI 全绿，新测试全部写入新栈。

### 第二阶段：纯单元测试迁移

- **目标**：将所有无容器依赖的纯逻辑、规则与配置声明式单测从 `node:test` 迁移为 TypeScript Vitest 单测。
- **范围**：
  - 首批（领域模型、文章检索、鉴权策略、数据库连接健康检查、精选排序、SEO 元数据、站点设置、访客记录纯规则）迁入 `tests/unit/` 并清理对应 `.mjs`（本阶段首批已合入集成基线）。
  - 其余批次（内容表单校验、Markdown 渲染与目录、媒体处理、页面滚动控制器、渲染质量与部署配置声明校验）逐批迁入 `tests/unit/` 并删除原 `tests/*.test.mjs`。
- **退场标志**：仓库内不再残留无 `.http.` / `.integration.` 后缀的旧单元测试文件，移除 `package.json` 中的 `test:legacy` 脚本及无用入口。

### 第三阶段：数据库集成测试迁移

- **目标**：将依赖临时 PostgreSQL 容器的数据库集成测试迁入 `tests/integration/`。
- **范围**：
  - 将 `tests/database.integration.mjs`（迁移、重复 seed、备份恢复、内容生命周期）与 `tests/visitors.integration.mjs`（访客记录持久化与保留策略）迁移为 TypeScript Vitest 集成套件，复用 `vitest.config.mts` 的串行 `integration` 项目配置。
- **退场标志**：新集成测试在 `pnpm test tests/integration` 下稳定通过并接入 CI 与 `tests/all.runner.sh`，删除对应旧 `.integration.mjs` 文件。

### 第四阶段：端到端测试拆分与迁移及旧栈退场

- **目标**：拆解庞大的单体浏览器测试文件，将全部 HTTP/浏览器套件迁至 `@playwright/test` 并完成旧栈清理。
- **范围**：
  - 建立公开站 Playwright 测试夹具，拆分 `tests/public-site.http.test.mjs` 为独立业务域套件：核心冒烟（`@smoke`）、公开站双语与内容浏览、WebGL 点云加载与弱设备降级（`@cloud`）、文章发布与撤下、文章搜索、生产模式媒体上传、访客流程与移动端后台/作品适配（`@mobile`）。
  - 逐域验证全绿并切换到 `tests/e2e/*.spec.ts` 后，删除对应的旧 `*.http.*.mjs`、`*.runner.mjs` 与 `tests/public-http-suites.mjs`。
- **最终退场标志**：
  - 清理 `tests/register-paths.mjs`、旧版手写 runner 与 `devDependencies` 中冗余的独立 `playwright` 依赖（仅保留 `@playwright/test`）。
  - `tests/all.runner.sh` 与 CI 完全收敛到 `pnpm check`、`pnpm test`、`pnpm test tests/integration`、`pnpm test:e2e` 与 `pnpm build`。
