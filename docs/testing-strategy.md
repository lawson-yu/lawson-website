# Testing Strategy

> 本文件只记录本项目的测试分层边界、核心风险链路与豁免约定；具体运行脚本与工具配置以项目配置文件为准，领域术语遵循 [GLOSSARY.md](../GLOSSARY.md)。

## 1. 测试分层与 Seam 归属

遵循 **Testing Trophy + 最低成本单层覆盖**：同一业务风险只在成本最低且可信的唯一一层验证，不在单元、集成与 E2E 间重复枚举。日常开发仅运行静态检查与受影响层测试；仅在改动触及 P0 主链路或合并/发版前运行 E2E。

| 层级 | 本项目负责验证的风险 | 典型 Seam / 位置 | 依赖替身策略（`codebase-design` 分类） |
| --- | --- | --- | --- |
| **静态检查** | 语法、类型、Prisma Schema 契约与生产构建可用性 | 全仓（`pnpm check`、`pnpm build`） | —（`pnpm build` 仅作构建门禁，不再用 `next start` 重跑 E2E） |
| **单元测试** | 纯业务规则、算法、状态机（Markdown/SEO/搜索过滤/精选排序/滚动控制/渲染质量/媒体校验）与复杂 `"use client"` 交互状态 | `tests/unit/`（Node 与 `happy-dom`） | `In-process` 直测；组件单测严禁 mock 异步 Server Components、真实路由、WebGL 或云存储 |
| **集成测试** | 数据库迁移、seed、备份恢复、文章/作品/精选内容状态流转、站长密码管理、旧访客账号清理、RSS 生成与媒体上传校验 | `tests/integration/`（Node 串行） | `Local-substitutable`（临时 Docker PostgreSQL）；外部对象存储 COS 属 `True external`，以本地替身/fake 覆盖 |
| **E2E / 冒烟** | **严格限额**：仅覆盖下文 3 条 P0 核心业务主链路 | `tests/e2e/`（Chromium） | 隔离 Next.js 沙箱 + 临时 Docker PostgreSQL |

## 2. P0 核心业务链路（E2E 保底）

仅以下三条链路保留浏览器 E2E 自动化验证，其余浏览/筛选/细节边界全部下沉至单测或集成层：

- **公开站核心可达与双语冒烟**：访问首页、文章页、作品页并切换中英文界面语言 → 页面正常渲染不白屏、主导航与路由可用（保障公开站基本可用性）。
- **站长账号鉴权与内容生命周期**：站长账号登录后台 → 新建/发布/撤下文章 → 公开站可见性同步生效（保障核心写入与状态流转闭环）。
- **站长密码登录与 `/admin` 权限隔离**：未登录访问后台重定向至 `/admin-login`，站长通过表单密码登录与退出闭环可用，错误密码与遗留普通访客会话访问后台被拦截（保障后台鉴权边界）。

## 3. 项目专属豁免清单（默认不写自动化测试）

- **纯文案、翻译词条与静态样式微调**：无分支逻辑，由静态检查与人工目视兜底。
- **无分支逻辑的薄透传胶水层、框架/第三方库自身行为与纯类型声明**：不重复验证 Next.js、Prisma、next-intl 等上游能力。
- **视觉观感、滚动动效、3D 点云 WebGL 渲染/降级、移动端折行与抽屉交互**：底层纯算法/状态机保留单元测试；浏览器呈现与交互体验交由 `pnpm test:public-fixture` + `ego-browser` 目视验收，不维护脆弱浏览器 E2E。
- **文档、CI 工作流与部署配置元测试**：不编写正则/文本解析测试来锁死文档或 YAML 配置，交由静态检查与代码评审兜底。
- **真实云存储（COS）连通性**：属于 `True external`，发版前手动验证，不进入常规自动化套件。

## 4. 专项风险提升规则

- 涉及**后台鉴权边界、内容公开可见性（草稿/已发布/撤下）、数据库迁移与备份恢复、账号清理**的改动，必须补齐对应集成测试或 P0 回归验证，不适用常规豁免。

## 5. 本仓运行与排障提示

- **默认范围隔离**：`pnpm test` 未传路径时默认只跑 `tests/unit/`；运行数据库集成测试需显式传入 `pnpm test tests/integration`。
- **Docker 容器残留**：Playwright 被强杀（`SIGKILL`）可能导致临时库残留，用 `docker ps --filter name=lawson-ego-` 排查并通过 `docker compose -p <项目名> down -v` 清理。
- **本地/虚拟机数据库连接**：若数据库连接失败，确认测试进程可通过 `127.0.0.1` 访问 Compose 映射的 PostgreSQL 端口；在 macOS 上复现 Ubuntu CI 时，将 Node 与 Docker 置于同一 Linux 虚拟机内运行。
- **Next.js 锁冲突**：同一工作树同时运行多个 `next dev` 会争用 `.next/dev/lock`（报 `Another next dev server is already running`）；手动调试或并行复跑时使用已安装依赖的独立工作树。
