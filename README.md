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

在仓库根目录将 [生产配置模板](.env.production.example) 复制为 `.env.production` 并填写。已有数据库若由 `prisma db push` 初始化，先备份、核对结构并建立迁移基线。更新已有部署前运行 [备份脚本](scripts/backup-postgres.sh)。发布执行 `./scripts/deploy.sh`。生产首发的站点设置由 [初始化 SQL](prisma/initialize-site.sql) 创建，后续通过后台维护。

### 定时任务

使用 [备份配置模板](.env.backup.example) 创建根目录的 `.env.backup`。已有 `deploy/backup.env` 时，更新代码前将其复制为 `.env.backup`，确认新配置生效后删除旧文件。启用 COS 上传时，为 systemd 服务的运行账号配置 [COSCLI](https://cloud.tencent.com/document/product/436/63144)。

核对 [systemd 配置](scripts/systemd/) 中的运行账号和仓库路径，在服务器上安装并启用定时任务。

```bash
sudo install -m 644 scripts/systemd/*.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now lawson-website-backup.timer lawson-website-visitor-cleanup.timer
```

手动执行可运行 [备份脚本](scripts/backup-postgres.sh) 或 [访客访问记录清理脚本](scripts/cleanup-visitor-records.sh)。

### 数据库恢复

先在隔离环境演练。恢复会覆盖备份涉及的数据库对象。确认目标库和归档，停止其他写入进程，并将示例路径改为实际备份文件。每条命令成功后再执行下一条。

```bash
source scripts/production-compose.sh
backup_file=backups/postgres/lawson_website-示例时间戳.dump

production_compose exec -T postgres pg_restore --list < "$backup_file" > /dev/null
production_compose exec -T postgres printenv POSTGRES_DB
production_compose stop app
production_compose exec -T postgres \
  sh -c 'pg_restore --exit-on-error --clean --if-exists --username="$POSTGRES_USER" --dbname="$POSTGRES_DB"' \
  < "$backup_file"
```

恢复失败时保持应用停止，排查后重试。成功后确认应用版本与数据库兼容，再运行 `production_compose start app` 并检查站点的 `/api/health` 和关键数据。

## 测试

首次运行浏览器测试前，启动 Docker 并执行 `pnpm exec playwright install chromium`。数据库和浏览器套件会自行启动临时 PostgreSQL。

| 命令 | 适用场景 |
| --- | --- |
| `pnpm check` | 运行 ESLint、`tsc --noEmit` 与 `prisma validate` 静态检查 |
| `pnpm test` | 运行 Vitest 单元与组件单测；传入文件路径或 `tests/integration` 可按需复跑（如 `pnpm test tests/integration`） |
| `pnpm test:e2e` | 运行 `@playwright/test` 浏览器端到端测试；支持 `pnpm test:e2e -- --grep @smoke` 或传入单个文件 |
| `pnpm test:all` | 运行完整验收流程，包括静态检查、新旧全部测试套件与生产构建 |
| `pnpm test:legacy` | 过渡期命令，运行尚未迁移的 `node:test` 旧单元测试 |
| `pnpm test:public-fixture` | 启动 ego-browser 验收站点，打开终端打印的本地地址 |

测试分层、渐进迁移路线见 [测试策略与迁移路线](docs/testing.md)，专项复跑编排见 [完整测试脚本](tests/all.runner.sh)。

- 复跑文章发布与后台 E2E 时，开发模式运行 `pnpm test:e2e tests/e2e/articles.spec.ts`；如需针对生产构建复跑，先执行 `pnpm build`，再运行 `TEST_NEXT_COMMAND=start PLAYWRIGHT_SKIP_WEBSERVER=1 pnpm test:e2e tests/e2e/articles.spec.ts`。
- 复跑文章搜索与媒体上传端到端测试时，可执行 `pnpm test:e2e tests/e2e/article-search.spec.ts tests/e2e/media-upload.spec.ts`。

### HTTP 测试排障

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

- [架构决策记录](docs/adr/)
- [测试策略与迁移路线](docs/testing.md)