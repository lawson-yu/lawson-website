# Lawson 个人网站 Starter

基于 Next.js、Prisma/PostgreSQL 的个人网站全栈骨架。

## 本地启动

```bash
cp .env.example .env
pnpm install
pnpm db:up
pnpm db:migrate
pnpm dev
```

预置中英文演示文章和站内作品：`pnpm db:seed:demo`。此命令只补充不存在的演示 slug；日常 `pnpm db:seed` 仍只写基础 fixture。

## 测试与 CI 排障

`pnpm test:fast` 运行快速测试，`pnpm test:http` 运行 HTTP 测试，`pnpm test` 运行两组。HTTP 测试需要 Playwright Chromium 和可用的 Docker Compose，测试会创建并清理自己的临时 PostgreSQL。

在 Ubuntu 工作环境中使用 Node 24 和 Corepack。在仓库根目录执行以下命令，可按用例名称定向复现。让 Node 和 Docker 服务运行在同一个 Ubuntu 主机上，测试会通过 `127.0.0.1` 访问 Compose 发布的数据库端口。

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm exec playwright install --with-deps chromium
CI=true pnpm exec node --test --test-name-pattern='根路径固定 301' tests/public-site.http.test.mjs
```

验证 WebGL 回访时，将测试名称换成 `首页跨页回访`。在 macOS 上复现 Ubuntu CI 时，可在 Linux 虚拟机内运行这组命令；将 Docker Desktop 的 socket 挂进普通容器，会使 Docker 发布端口与 Node 的 `127.0.0.1` 位于不同网络环境。

## 目录导航

```text
src/       页面、组件与服务端代码
prisma/    数据模型与迁移
scripts/   部署与备份脚本
deploy/    备份任务配置
caddy/     反向代理配置
docs/      Agent 与运维说明
```

## 目录约定

| 情况 | 落位 |
| --- | --- |
| 只被一个页面使用 | 页面目录下的 `_components/`（下划线目录不进路由） |
| 被两个及以上页面使用 | `src/components/` |
| 被复用的有状态逻辑 | `src/hooks/use-*.ts` |
| 纯函数 | `src/lib/` |
| 数据访问与 Server Actions | `src/server/` |

组件默认是服务端组件，只有需要浏览器 API、动画或交互时才加 `"use client"`。

基础布局、间距和常见响应式样式直接使用 Tailwind；复用的界面优先使用组件和变体。跨元素联动、多条件动效和浏览器回退放在就近的 SCSS Module，确需全局生效的自定义基础规则使用 SCSS。Tailwind 与 shadcn CLI 共用同一个 CSS 入口。

## 文档

- [部署、备份与恢复](docs/operations.md)
- 架构决策记录：[docs/adr/](docs/adr/)