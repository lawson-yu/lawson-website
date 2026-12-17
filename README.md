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

运行 `pnpm db:seed:demo` 可补充基础示例作品、中英文演示文章、站内作品和演示站点设置。已有记录会保留。`pnpm db:migrate`、`pnpm db:seed:demo` 和 `pnpm db:studio` 只连接本地 Compose 数据库。若终端另有 `DATABASE_URL` 且与 `.env` 不同，命令会停止。

## 生产发布

单机 VPS + Docker Compose 部署，合入 `main` 且 CI 通过后由 [deploy.yml](.github/workflows/deploy.yml) 自动发布（发版前自动备份数据库），日常定时备份与状态查询由 [ops.yml](.github/workflows/ops.yml) 托管。

首次上线、重新部署、站长密码初始化、Umami 配置、COS 双桶设置与数据库恢复均见唯一入口：[极简运维速查手册](docs/deployment-ops.md)。

## 测试

首次运行浏览器测试前，启动 Docker 并执行 `pnpm exec playwright install chromium`。数据库和浏览器套件会自行启动临时 PostgreSQL。

| 命令 | 适用场景 |
| --- | --- |
| `pnpm check` | 运行 ESLint、`tsc --noEmit` 与 `prisma validate` 静态检查 |
| `pnpm test` | 运行 Vitest 单元与组件单测；传入文件路径或 `tests/integration` 可按需复跑（如 `pnpm test tests/integration`） |
| `pnpm test:e2e` | 运行 `@playwright/test` P0 核心端到端测试（Chromium）；支持传入单个 `.spec.ts` 文件 |
| `pnpm test:all` | 运行完整验收流程，包括静态检查、全部测试套件与生产构建 |
| `pnpm test:public-fixture` | 启动 `ego-browser` 视觉验收站点，打开终端打印的本地地址 |

测试分层、P0 链路、豁免规则与排障提示见 [测试策略](docs/testing-strategy.md)，完整串联脚本见 [tests/all.runner.sh](tests/all.runner.sh)。

## 按需性能检查

安装 Chrome 后，可对线上地址或本地生产构建运行免费性能检查。本地先启动生产服务，以下示例使用 3101 端口。

```bash
pnpm build
pnpm start --hostname 127.0.0.1 --port 3101
```

保持服务运行，再在另一终端执行。待测地址和端口应与服务启动日志一致。

```bash
pnpm perf:audit http://127.0.0.1:3101/zh
pnpm perf:audit http://127.0.0.1:3101/zh --device desktop
```

命令参数和报告位置见 `pnpm perf:audit --help`；HTML 报告可在浏览器中打开。

让 Agent 检查或优化性能时，使用项目级 [web-performance Skill](.agents/skills/web-performance/SKILL.md)。交互卡顿可进一步按 Skill 中的 DevTools CLI 指引录制性能轨迹。优化效果使用相同条件的多次采集比较，开发模式测量仅用于排障。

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

- [极简运维速查手册](docs/deployment-ops.md)
- [架构决策记录](docs/adr/)
- [测试策略](docs/testing-strategy.md)
