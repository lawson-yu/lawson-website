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

运行 `pnpm db:seed:demo` 可补充中英文演示文章和站内作品。已有的演示 slug 会跳过，`pnpm db:seed` 只写入基础 fixture。

## HTTP 测试排障

- 数据库连接失败时，确认测试进程可通过 `127.0.0.1` 访问 Compose 发布的 PostgreSQL 端口。在 macOS 上复现 Ubuntu CI 时，可在同一台 Linux 虚拟机内运行 Node 和 Docker。
- 遇到 `Another next dev server is already running` 时，在已安装依赖的独立工作树运行测试。同一工作树里的 Next dev 即使端口不同，也可能争用同一把锁。

## 目录约定

| 情况 | 落位 |
| --- | --- |
| 只被一个页面使用 | 页面目录下的 `_components/`（下划线目录不进路由） |
| 被两个及以上页面使用 | `src/components/` |
| 被复用的有状态逻辑 | `src/hooks/use-*.ts` |
| 纯函数 | `src/lib/` |
| 数据访问与 Server Actions | `src/server/` |

组件默认是服务端组件，只有需要浏览器 API、动画或交互时才加 `"use client"`。

基础布局、间距和常见响应式样式直接使用 Tailwind；复用的界面优先使用组件和变体。跨元素联动、多条件动效和浏览器回退放在就近的 SCSS Module，确需全局生效的自定义基础规则使用 SCSS。

后台主题变量限定在 `body.admin-theme`。修改主题时，确认挂载到 `body` 的弹层能继承变量，且公开页样式保持不变。

## 文档

- [部署、备份与恢复](docs/operations.md)
- [架构决策记录](docs/adr/)