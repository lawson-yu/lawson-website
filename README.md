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

### 访问分析

在 Umami Cloud 创建站点后，将站点标识填入 `.env.production` 的 `UMAMI_WEBSITE_ID`；留空则不加载统计。Caddy 将 `/analytics/script.js` 和 `/api/send` 转发给 Umami，公开页面使用无 Cookie 统计并排除查询参数。调整配置后按正常部署流程更新应用和 Caddy。

上线后分别从中国大陆和海外打开文章、点击作品外链，在浏览器确认请求走本站域名，再到 Umami 看板核对页面浏览、来源及 `project-outbound` 事件的 `project` 标识。两地实际收数尚待上线验证。

### 站长密码

在服务器的 `.env.production` 中设置 `ADMIN_EMAILS`，并保留 Google 登录配置直至新登录通过生产验收。部署包含本改动的版本后，在仓库目录运行以下命令，按提示输入密码；输入不会回显，也不要把密码写入命令参数或 shell 历史。邮箱必须在白名单中；白名单只有一个邮箱时可省略邮箱参数。

```bash
source scripts/production-compose.sh
production_compose --profile migration run --rm --entrypoint node migrate scripts/owner-password.mjs owner@example.com
```

同一命令用于初始化和重设。密码长度为 8 至 128 个字符，只保存哈希；重设会撤销该站长的现有会话，包括 Google 会话。已有同邮箱账号会保留内容和 Google 关联。请从安全终端操作，并确认目标数据库配置正确。限流在单个应用进程内生效：每分钟最多五次邮箱登录尝试；重启进程会重置计数，多实例部署需要共享限流存储。

生产验收：在无痕窗口访问 `/admin`，使用站长邮箱和新密码登录，读取后台并完成一项必要的写操作，确认保存后刷新仍有效，再退出并确认后台受限。确认错误密码被拒绝、反复错误触发限流；重设时确认旧密码失效且新密码可用。保留 Google 登录直到上述验证完成，再执行后续切换工单；不要在此步骤清理访客数据。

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

首次运行浏览器测试前，启动 Docker 并执行 `pnpm exec playwright install chromium`。数据库和 HTTP 套件会自行启动临时 PostgreSQL。

| 命令 | 适用场景 |
| --- | --- |
| `pnpm test` | 日常改动，检查纯规则、媒体处理和部署配置等快速用例 |
| `pnpm test:smoke` | 验证搜索阅读、切换语言保留筛选、发布后公开、后台权限、手机首页入口 |
| `pnpm test:all` | 运行 CI 使用的完整测试流程，包括生产构建、数据库备份恢复以及搜索、文章和媒体集成测试 |
| `pnpm test:public-fixture` | 启动 ego-browser 验收站点，打开终端打印的本地地址 |

专项复跑命令见 [完整测试脚本](tests/all.runner.sh)。访问分析专项测试使用本地隔离数据库和上游替身，不写入 Umami 看板；先下载 [Umami 官方脚本](https://cloud.umami.is/script.js) 到临时路径，然后运行 `TEST_UMAMI_SCRIPT=/临时路径/script.js node --test tests/analytics.http.test.mjs`。Caddy 代理测试使用本地 Caddy 可执行文件：`TEST_CADDY_BIN=/Caddy路径/caddy node --test tests/analytics-proxy.http.test.mjs`。

- 改代码后复跑文章发布时，用 `TEST_NEXT_COMMAND=dev node tests/articles.http.runner.mjs`。运行器会准备临时数据库，显式指定 `dev` 可避免使用上一次的构建产物。
- 复跑媒体测试时，先执行 `pnpm build`，再执行 `node --test tests/media.http.integration.mjs`。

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