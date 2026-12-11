# 单机 VPS 本地构建 CD、发版前自动备份与 COS 双桶隔离

生产环境沿用单台 VPS + Docker Compose（`compose.prod.yaml`、`Dockerfile`、`scripts/production-compose.sh`），由 Caddy 承担反向代理与 HTTPS 证书自动申请和续期，不引入 Kubernetes、独立数据库托管或切换回 Nginx。

持续部署（CD）采用「方案 A：VPS 本地构建」：由 GitHub Actions 的 [deploy.yml](../../.github/workflows/deploy.yml) 在 CI 工作流（`.github/workflows/ci.yml`，name 为 `检查`）于 `main` 分支通过后自动触发（同时支持 `workflow_dispatch` 手动触发），通过原生 `ssh` 登录 VPS 拉取最新 `main` 代码并执行 [deploy.sh](../../scripts/deploy.sh)，在服务器本地完成镜像构建与滚动发布。工作流通过 `concurrency`（`group: production-deploy`、`cancel-in-progress: false`）串行化发布，避免多次提交并发部署互相踩踏；连接层只依赖系统原生 `ssh`，不引入重型第三方 action，减少供应链依赖。发布成功后，`scripts/deploy.sh` 自动执行悬空镜像与 7 天前构建缓存清理，避免单机长期运行耗尽磁盘。因为 Next.js 与 Prisma 镜像需要在 VPS 本地构建，服务器需满足 **≥ 2GB 可用内存或配置等效 Swap**（当前生产机器为 4C/8GB/120GB，充裕满足要求）。

发版前自动备份内建于 `scripts/deploy.sh`：在执行数据库迁移和替换 `app` 容器之前，先检测生产 `postgres` 容器是否已经在运行且数据库可连通。若已在运行（已有线上部署更新），先调用 [backup-postgres.sh](../../scripts/backup-postgres.sh) 生成最新快照，备份失败则中止发布；若尚未运行（首次全新部署），打印提示并跳过备份直接初始化，避免阻塞首次上线；紧急情况下可通过 `SKIP_PRE_DEPLOY_BACKUP=1` 跳过该步骤。

对象存储实行**COS 双桶隔离**，且**统一复用项目内置的腾讯云 COS SDK（`cos-nodejs-sdk-v5`）**，宿主机不再额外安装或配置 `coscli`：
- **图片桶（公有读私有写）**：仅存放网站媒体图片（见 [0002](0002-media-assets.md)），在 COS 控制台开启版本控制防误删；**绝不能**将数据库备份上传到公有读图片桶。
- **备份桶（独立私有读写）**：专门存放 PostgreSQL 归档，通过 `.env.backup` 中的 `COS_BACKUP_*` 指向该桶，由 `migrate` 容器内的 [cos-backup.mjs](../../scripts/cos-backup.mjs) 执行上传/拉取/列出，并在 COS 控制台配置生命周期规则（如 90 天自动过期）。

日常定时备份与轻量运维统一收敛到 GitHub Actions 工作流 [ops.yml](../../.github/workflows/ops.yml)（不再在 VPS 上维护 `systemd` 定时器）：
- 每周一凌晨 03:00（北京时间，UTC `0 19 * * 0`）自动远程触发 `./scripts/backup-postgres.sh`，失败时自动通过 GitHub 邮件通知。
- 支持 `workflow_dispatch` 手动一键查看容器状态/磁盘/日志（`status`）或立即备份（`backup`），降低日常登录 VPS 的频率。

首次上线与全新重装提供本地交互式向导 [setup-wizard.sh](../../scripts/setup-wizard.sh)，统一完成 SSH 部署密钥、GitHub Secrets、域名与 COS 双桶核对、随机密钥与 `.env` 生成、远程环境安装与首次部署。

## 考虑过的替代方案

- **方案 B（GitHub Actions 构建镜像并推送 GHCR，VPS 仅拉取运行）**：可降低 VPS 构建时的 CPU/内存峰值，但需要额外维护镜像仓库凭据、`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` 等构建期 secret 传递以及镜像清理策略；单人站点在 4C/8GB VPS 上本地构建更简单直观。
- **在 VPS 上安装 `coscli` 配合 `systemd` 定时器**：早期方案需要在宿主机维护 `coscli` 安装与别名配置、systemd unit 权限与用户名路径，且定时任务静默失败无告警；改为容器内置 COS SDK + GitHub Actions 定时触发后，宿主机只依赖 Docker 与 Git，维护面显著缩小。
- **把数据库备份放进图片桶的子前缀**：省去多建一个存储桶，但公有读桶一旦前缀暴露或权限配置失误就会直接泄露全站数据库备份，风险不可接受。
- **在 VPS 上改用 Nginx + Certbot**：需要自行维护证书续期 cron 与配置模板，不如 Caddy 开箱即用的自动 HTTPS 简洁。

## 后果

- 每次合入 `main` 且 CI 通过后自动触发一次串行生产部署，发版前自动完成数据库快照，发版后自动清理过期 Docker 垃圾。
- VPS 宿主机彻底去除 `coscli` 与 `systemd` 定时器配置，重装迁移成本极低；但需注意 GitHub Actions 定时任务若仓库连续 60 天无任何提交会被 GitHub 自动暂停（GitHub 会发邮件提醒重新启用）。
- 定时备份、发版前备份与图片防误删职责清晰分离，仍需在 COS 控制台分别为图片桶开启版本控制、为私有备份桶设置 90 天生命周期规则（由 `scripts/setup-wizard.sh` 逐步引导核对）。
