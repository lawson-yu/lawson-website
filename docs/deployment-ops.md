# 极简运维速查手册

> 面向首次上线、全新重装与日常“零 SSH”维护的速查指南。背景决策见 [ADR 0010](adr/0010-vps-deployment-cd-and-backups.md)，领域术语以 [GLOSSARY.md](../GLOSSARY.md) 为准。

## 架构一眼看懂

```text
GitHub main 通过 CI (.github/workflows/ci.yml)
  └─▶ 自动触发 CD (.github/workflows/deploy.yml)
        └─▶ SSH 登录 VPS，拉取 main 并执行 ./scripts/deploy.sh
              ├─ 若 postgres 已运行：先执行 ./scripts/backup-postgres.sh（容器内 COS SDK 上传）
              ├─ 执行 Prisma 迁移与初始化 SQL
              ├─ 更新 app 与 Caddy（Caddy 自动申请/续期 HTTPS 证书）
              └─ 自动清理无用悬空镜像与 7 天前构建缓存（防爆盘）

GitHub Actions 运维与定时备份 (.github/workflows/ops.yml)
  ├─ 每周一凌晨 03:00（北京时间）自动远程备份数据库，失败自动发 GitHub 邮件提醒
  └─ 网页点按钮即可「查看线上状态与最近日志」或「立即备份数据库」
```

各个组件的分工很简单：
- **VPS + Docker Compose**（`compose.prod.yaml`）：一台服务器跑全部服务（`postgres`、`app`、`caddy`），`migrate` 只在发布/备份上传时临时运行。**宿主机只需安装 Docker 和 Git，无需安装 `coscli`，也无需配置 `systemd` 定时器。**
- **Caddy**：唯一对外暴露 80/443 端口的入口，负责把域名流量转发给 `app:3000` 并自动申请/续期 SSL 证书。
- **COS 双桶隔离（统一使用项目内置腾讯云 COS SDK）**：
  - **图片桶（公有读私有写）**：只放网站媒体图片，**开启版本控制**防误删；**绝不能**把数据库备份传到这里。
  - **备份桶（独立私有读写）**：只放数据库备份，**配置生命周期规则（如 90 天自动过期）**控制成本。
- **日常发版与回滚**：合入 `main` 且 CI 通过即自动发布；若发版后发现代码问题，直接在 GitHub 对问题 PR 点 **Revert** 合入 `main` 即可自动回滚。

---

## 全新上线 / 重新部署（推荐：交互式一键向导）

在**你自己的本地电脑**（项目仓库根目录）直接运行：

```bash
./scripts/setup-wizard.sh
```

向导共 7 个阶段，支持随时 `Ctrl-C` 中断并重跑（已填项会自动记住）：
1. **VPS 连接与 GitHub Secrets**：自动生成专用无密码部署密钥，引导放公钥到 VPS，并自动通过 `gh` 写入所有 GitHub Actions Secrets。
2. **域名与站长邮箱**：录入站点域名、`ADMIN_EMAILS`、可选 `UMAMI_WEBSITE_ID`。
3. **核对 COS 图片桶**：自动打开腾讯云 COS 控制台，逐项核对「公有读私有写 + 版本控制」并录入配置。
4. **核对 COS 私有备份桶**：逐项核对独立的「私有读写 + 90 天生命周期」并写入 `.env.backup`。
5. **自动生成强随机密钥**：自动生成数据库密码、`BETTER_AUTH_SECRET`、`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`，写入本地 `.env.production`。
6. **远程初始化与首次部署**：自动在 VPS 检查/安装 Git 与 Docker、拉取代码、上传两份 `.env`（权限 600）并执行 `./scripts/deploy.sh`。
7. **初始化站长密码与线上验收**：通过 SSH 交互设置站长登录密码，并给出 `/api/health`、后台上传图片、GitHub Actions 备份验收清单。

> 若未安装或未登录 `gh` CLI，向导会在结尾列出需要手动补填到 **GitHub → Settings → Secrets and variables → Actions** 的 Secret 列表：
> `VPS_HOST`、`VPS_USER`、`VPS_SSH_KEY`（必填）以及 `VPS_PORT`、`VPS_APP_DIR`、`VPS_SSH_KNOWN_HOSTS`（可选，推荐配置）。

---

## 日常免登服务器运维

平时绝大多数操作都不需要 SSH 登录服务器：

- **发布新版本**：合并代码到 `main`，等待 CI（`检查`）通过后自动触发 `生产部署`。
- **回滚纯代码问题**：在 GitHub 对出问题的 PR 点击 **Revert** 并合入 `main`，等待自动重新部署。
- **查看线上状态与报错日志**：打开 GitHub → **Actions** → **运维与定时备份** → **Run workflow** → `action` 选 **`status`**。
- **手动立即备份数据库**：打开 GitHub → **Actions** → **运维与定时备份** → **Run workflow** → `action` 选 **`backup`**。
- **定时备份失败提醒**：每周一凌晨 03:00 自动执行；若失败，GitHub 会自动发送告警邮件。（注意：若仓库连续 60 天无任何提交，GitHub 会暂停定时任务并提前发邮件提醒点击重新启用。）
- **站点存活监控（强烈推荐）**：在 UptimeRobot 或 Better Stack 免费添加一个 HTTP 监控指向 `https://<你的域名>/api/health`，网站异常时第一时间收到通知。

---

## 服务器专项维护（按需登 VPS）

### 站长密码（初始化 / 重设）

在服务器的 `.env.production` 中配置 `ADMIN_EMAILS` 并完成 `./scripts/deploy.sh` 后，在 VPS 仓库目录运行以下命令交互输入密码（输入不回显，勿将密码写入命令参数或 shell 历史；白名单仅一个邮箱时可省略邮箱参数）：

```bash
source scripts/production-compose.sh
production_compose --profile migration run --rm --entrypoint node migrate scripts/owner-password.mjs owner@example.com
```

- 同一命令用于初始化和重设；密码 8~128 位，仅存哈希，重设会撤销全部现有会话。
- 登录限流在单进程内生效（每分钟最多 5 次尝试，重启进程重置）。
- 验收：无痕窗口访问 `/admin` 登录并完成一次后台写操作，确认退出后 `/admin` 重新受限、错误密码被拒。

### 访问分析（Umami）

在 Umami Cloud 创建站点后，将站点标识填入 `.env.production` 的 `UMAMI_WEBSITE_ID`（留空则不加载统计），再按正常流程部署。Caddy 会将 `/analytics/script.js` 和 `/api/send` 转发至 Umami，公开页面采用无 Cookie 统计并排除查询参数。

### 沿用旧库时清理旧访客账号

全新数据库无需此步骤。若沿用曾开启 Google 访客登录的旧库，先执行 `./scripts/backup-postgres.sh` 备份并核对白名单邮箱与已有密码账号，停止旧版写入后执行 `./scripts/deploy.sh` 完成迁移，再对人工核对确认的旧访客账号 ID 分批执行清理（白名单与密码账号受保护，未确认身份的账号保留）：

```bash
source scripts/production-compose.sh
production_compose --profile migration run --rm --entrypoint node migrate scripts/cleanup-legacy-visitors.mjs <已核对访客ID...>
```

---

## 应急排障与数据库恢复（仅出事故时登 VPS）

以下仅在极少数需要手动恢复数据库或排查底层问题时，在 VPS 仓库目录（默认 `/opt/lawson-website`）执行。

### 常用容器与手动备份命令

```bash
source scripts/production-compose.sh

# 查看容器状态与实时日志
production_compose ps
production_compose logs -f --tail=100 app

# 手动执行一次完整数据库备份（含校验与 COS SDK 上传）
./scripts/backup-postgres.sh

# 查看本地备份 / 列出 COS 私有备份桶中的云端备份
ls -lh backups/postgres/
set -a && source .env.backup && set +a
production_compose --profile migration run --rm --no-deps -T \
  -e COS_BACKUP_BUCKET -e COS_BACKUP_REGION -e COS_BACKUP_PREFIX \
  -e COS_BACKUP_SECRET_ID -e COS_BACKUP_SECRET_KEY \
  --entrypoint node migrate scripts/cos-backup.mjs list
```

如备份链路临时故障、但必须紧急发布修复代码，可在手动执行发布时显式跳过发版前备份（日常切勿使用）：

```bash
SKIP_PRE_DEPLOY_BACKUP=1 ./scripts/deploy.sh
```

### 恢复数据库备份

> 注意：恢复会覆盖目标库对象，切勿对正在写入的库直接恢复；建议先确认备份文件完整。

如果本地备份已被轮转清理，先用内置 COS SDK 从私有备份桶拉回：

```bash
source scripts/production-compose.sh
set -a && source .env.backup && set +a
mkdir -p backups/postgres
production_compose --profile migration run --rm --no-deps -T \
  -v "$PWD/backups/postgres:/backups" \
  -e COS_BACKUP_BUCKET -e COS_BACKUP_REGION -e COS_BACKUP_PREFIX \
  -e COS_BACKUP_SECRET_ID -e COS_BACKUP_SECRET_KEY \
  --entrypoint node migrate scripts/cos-backup.mjs download \
  "lawson_website-替换为实际时间戳.dump" "/backups/lawson_website-替换为实际时间戳.dump"
```

然后执行恢复：

```bash
source scripts/production-compose.sh
backup_file=backups/postgres/lawson_website-替换为实际时间戳.dump

# 1. 校验备份归档可读
production_compose exec -T postgres pg_restore --list < "$backup_file" > /dev/null

# 2. 停止应用写入
production_compose stop app

# 3. 恢复数据库
production_compose exec -T postgres \
  sh -c 'pg_restore --exit-on-error --clean --if-exists --username="$POSTGRES_USER" --dbname="$POSTGRES_DB"' \
  < "$backup_file"

# 4. 确认应用版本与数据库结构兼容后重启应用并检查健康接口
production_compose start app
production_compose ps
```
