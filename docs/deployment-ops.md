# 极简运维速查手册

> 面向首次上线与日常维护的速查指南。背景决策见 [ADR 0010](adr/0010-vps-deployment-cd-and-backups.md)，领域术语以 [GLOSSARY.md](../GLOSSARY.md) 为准。

## 架构一眼看懂

```text
GitHub main 通过 CI (.github/workflows/ci.yml)
  └─▶ 自动触发 CD (.github/workflows/deploy.yml)
        └─▶ SSH 登录 VPS，拉取 main 并执行 ./scripts/deploy.sh
              ├─ 若 postgres 已运行：先执行 ./scripts/backup-postgres.sh（含可选 COS 上传）
              ├─ 执行 Prisma 迁移与初始化 SQL
              └─ 更新 app 与 Caddy（Caddy 自动申请/续期 HTTPS 证书）
```

各个组件的分工很简单：
- **VPS + Docker Compose**（`compose.prod.yaml`）：一台服务器跑全部服务（`postgres`、`app`、`caddy`），`migrate` 只在发布时临时运行一次。
- **Caddy**：唯一对外暴露 80/443 端口的入口，负责把域名流量转发给 `app:3000` 并自动申请/续期 SSL 证书。
- **COS 双桶隔离**：
  - **图片桶（公有读私有写）**：只放网站媒体图片，**开启版本控制**防误删；**绝不能**把数据库备份传到这里。
  - **备份桶（独立私有读写）**：只放数据库备份，**配置生命周期规则（如 90 天自动过期）**控制成本。
- **定时任务（仅 1 个）**：`lawson-website-backup.timer` 每周一凌晨 3:00 自动备份数据库并同步到私有备份桶。
- **CD 自动发布**：合入 `main` 且 CI 全部通过后自动上线；发版前会自动触发一次数据库备份（首次部署无库时自动跳过）。

---

## 首次上线初始化清单

按下面 6 步从零完成上线，建议逐项打勾确认。

### 1. 准备 VPS 基础环境（≥ 2GB 内存或 Swap）

由于发布时会在 VPS 本地构建 Docker 镜像，**建议物理内存 ≥ 2GB**；如果是 1GB/2GB 小内存机器，务必先配置好 2GB Swap，避免 `next build` 内存溢出。

在 VPS 上需要提前装好：
- **Docker 与 Docker Compose 插件**（`docker compose version` 可用）
- **Git**（用于拉取仓库代码）
- **COSCLI**（如需异地上传数据库备份到腾讯云 COS，按 [COSCLI 文档](https://cloud.tencent.com/document/product/436/63144) 为运行定时任务的账号配置好别名）

把仓库克隆到固定目录（默认 `/opt/lawson-website`，也可自定义并在 GitHub Secret `VPS_APP_DIR` 指定）：

```bash
sudo mkdir -p /opt/lawson-website
sudo chown "$USER:$USER" /opt/lawson-website
git clone <你的仓库地址> /opt/lawson-website
cd /opt/lawson-website
```

### 2. 配置腾讯云 COS 双桶与生命周期

在腾讯云 COS 控制台分别创建两个桶（推荐与 VPS 同地域，例如硅谷 `na-siliconvalley`）：

1. **图片桶（媒体用）**：
   - 访问权限设为**公有读私有写**，并绑定自定义域名（`MEDIA_PUBLIC_BASE_URL`）。
   - 在控制台开启**版本控制**，防止后台误删图片。
2. **备份桶（数据库备份专用）**：
   - 访问权限设为**私有读写**，**不要**开启公有读，也不要绑定公开域名。
   - 在控制台添加**生命周期规则**（例如：对前缀 `lawson-website/postgres/` 设置 **90 天后自动删除**）。
   - 使用 `coscli config add` 为该私有备份桶配置一个别名（例如 `lawson-backup`）。

### 3. 填写 `.env.production` 与 `.env.backup`

在 VPS 仓库根目录创建两份配置文件：

```bash
cp .env.production.example .env.production
cp .env.backup.example .env.backup
```

- **`.env.production`** 重点检查：
  - `APP_DOMAIN`：正式域名（如 `lawson-codes.dev`；若先用 IP 验证可暂时留空，见 `README.md`）。
  - `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` 与 `DATABASE_URL`：保持一致，`DATABASE_URL` 主机名必须是 `postgres`。
  - `BETTER_AUTH_SECRET`、`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`：用 `openssl rand -base64 32` 生成强随机值。
  - `ADMIN_EMAILS`：允许登录后台的**站长账号**邮箱白名单。
  - `UMAMI_WEBSITE_ID`：如需**访问分析**则填写，留空则不加载。
  - `MEDIA_DRIVER=cos` 及图片桶的 `COS_*`、`MEDIA_PUBLIC_BASE_URL`（注意这里是**图片桶**）。
- **`.env.backup`** 重点检查：
  - `COS_ALIAS`：填第 2 步为**私有备份桶**配置的 COSCLI 别名（留空则只做本地备份）。
  - `COS_PREFIX` / `BACKUP_RETENTION`：按需覆盖，默认云端前缀 `lawson-website/postgres`、本地保留最近 `4` 份。

### 4. 首次部署与初始化站长密码

首次部署直接运行：

```bash
./scripts/deploy.sh
```

脚本会自动识别这是首次部署（`postgres` 尚未运行），跳过发版前备份并完成构建、建库、迁移、站点初始化与启动。接着初始化**站长账号**密码（输入不会回显）：

```bash
source scripts/production-compose.sh
production_compose --profile migration run --rm --entrypoint node migrate scripts/owner-password.mjs owner@example.com
```

完成后做一次最小线上验收：
1. 检查健康接口：`curl -fsS https://<你的域名>/api/health`（未配域名先用 `http://<服务器IP>/api/health`）。
2. 无痕浏览器访问 `/admin`，使用站长邮箱和密码登录，确认后台读写与退出正常。

### 5. 安装每周定时备份任务

检查 [lawson-website-backup.service](../scripts/systemd/lawson-website-backup.service) 中的 `User`（默认 `ubuntu`）和 `WorkingDirectory`（默认 `/opt/lawson-website`）是否与实际 VPS 一致，然后安装并启用唯一一个定时器：

```bash
sudo install -m 644 scripts/systemd/*.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now lawson-website-backup.timer
```

### 6. 配置 GitHub Actions Secrets 接入 CD

在 GitHub 仓库的 **Settings → Secrets and variables → Actions** 中添加以下 Secrets：

| Secret 名称 | 是否必填 | 说明 |
| --- | --- | --- |
| `VPS_HOST` | 必填 | VPS 公网 IP 或域名 |
| `VPS_USER` | 必填 | 登录 VPS 的用户名（需有目录读写与 Docker 权限） |
| `VPS_SSH_KEY` | 必填 | 对应的 SSH 私钥全文（建议使用专用的无密码部署密钥） |
| `VPS_PORT` | 可选 | SSH 端口，默认 `22` |
| `VPS_APP_DIR` | 可选 | VPS 上的仓库路径，默认 `/opt/lawson-website` |
| `VPS_SSH_KNOWN_HOSTS` | 可选（推荐） | `ssh-keyscan -p <端口> -H <VPS_HOST>` 的输出；未配置时工作流会临时扫描主机指纹并打印提示 |

配置完成后，后续每次向 `main` 推送或合并 PR 且 CI（`检查`）通过，就会自动触发部署；也可以在 GitHub Actions 页面对 **生产部署** 工作流点击 **Run workflow** 手动触发。

---

## 日常运维速查命令

以下默认在 VPS 仓库目录（如 `/opt/lawson-website`）执行。

### 查看容器状态和日志

```bash
source scripts/production-compose.sh

# 查看所有生产容器状态
production_compose ps

# 实时查看应用日志 / Caddy 日志 / 数据库日志
production_compose logs -f --tail=100 app
production_compose logs -f --tail=100 caddy
production_compose logs -f --tail=100 postgres
```

### 查看定时任务状态与备份日志

```bash
# 查看定时器下次触发时间
systemctl status lawson-website-backup.timer
systemctl list-timers lawson-website-backup.timer

# 查看最近备份服务日志
journalctl -u lawson-website-backup.service -n 50 --no-pager
```

### 手动备份（与紧急跳过发版前备份）

```bash
# 手动执行一次完整数据库备份（含校验与 COS 上传）
./scripts/backup-postgres.sh

# 查看本地已生成的备份文件
ls -lh backups/postgres/
```

如果备份链路临时故障、但必须立即紧急发布修复代码，可在手动执行发布时显式跳过发版前备份（日常切勿使用）：

```bash
SKIP_PRE_DEPLOY_BACKUP=1 ./scripts/deploy.sh
```

### 恢复备份

> 注意：恢复会覆盖目标库对象，切勿对正在写入的库直接恢复；建议先确认备份文件完整。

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

如果本地备份已被轮转清理，先用 `coscli cp cos://<COS_ALIAS>/<COS_PREFIX>/lawson_website-时间戳.dump backups/postgres/` 从私有备份桶拉回再执行上面步骤。

### 版本回滚

1. **仅代码问题（未涉及破坏性数据库迁移）**：
   在 GitHub 上 revert 问题提交并合入 `main` 等待 CD 自动发布；或直接在 VPS 检出上一个已知正常提交并运行 `./scripts/deploy.sh`。
2. **已执行不兼容的数据库迁移**：
   先按上方「恢复备份」把数据库恢复到本次发版前自动生成的快照（`backups/postgres/` 中最新的 `.dump` 文件），再切回旧版本代码并执行 `SKIP_PRE_DEPLOY_BACKUP=1 ./scripts/deploy.sh`（或直接在旧代码上重启容器），最后检查 `/api/health` 与后台核心功能。
