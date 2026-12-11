# 单机 VPS 本地构建 CD、发版前自动备份与 COS 双桶隔离

生产环境沿用单台 VPS + Docker Compose（`compose.prod.yaml`、`Dockerfile`、`scripts/production-compose.sh`），由 Caddy 承担反向代理与 HTTPS 证书自动申请和续期，不引入 Kubernetes、独立数据库托管或切换回 Nginx。

持续部署（CD）采用「方案 A：VPS 本地构建」：由 GitHub Actions 的 [deploy.yml](../../.github/workflows/deploy.yml) 在 CI 工作流（`.github/workflows/ci.yml`，name 为 `检查`）于 `main` 分支通过后自动触发（同时支持 `workflow_dispatch` 手动触发），通过原生 `ssh` 登录 VPS 拉取最新 `main` 代码并执行 [deploy.sh](../../scripts/deploy.sh)，在服务器本地完成镜像构建与滚动发布。工作流通过 `concurrency`（`group: production-deploy`、`cancel-in-progress: false`）串行化发布，避免多次提交并发部署互相踩踏；连接层只依赖系统原生 `ssh`，不引入重型第三方 action，减少供应链依赖。因为 Next.js 与 Prisma 镜像需要在 VPS 本地构建，服务器需满足 **≥ 2GB 可用内存或配置等效 Swap**，否则构建阶段容易因内存不足失败。

发版前自动备份内建于 `scripts/deploy.sh`：在执行数据库迁移和替换 `app` 容器之前，先检测生产 `postgres` 容器是否已经在运行且数据库可连通。若已在运行（已有线上部署更新），先调用 [backup-postgres.sh](../../scripts/backup-postgres.sh) 生成最新快照，备份失败则中止发布；若尚未运行（首次全新部署），打印提示并跳过备份直接初始化，避免阻塞首次上线；紧急情况下可通过 `SKIP_PRE_DEPLOY_BACKUP=1` 跳过该步骤。

对象存储实行**COS 双桶隔离**，对应两个独立存储桶与两套职责边界：
- **图片桶（公有读私有写）**：仅存放网站媒体图片（见 [0002](0002-media-assets.md)），在 COS 控制台开启版本控制防误删；**绝不能**将数据库备份上传到公有读图片桶。
- **备份桶（独立私有读写）**：专门存放 PostgreSQL 归档，通过 `.env.backup` 中的 `COS_ALIAS` 指向该桶，并在 COS 控制台配置生命周期规则（如 90 天自动过期）。

定时任务继续只保留 1 个（`scripts/systemd/lawson-website-backup.timer`，每周一凌晨 3:00 执行），不新增额外定时任务；日常代码发版依赖发版前自动备份兜底，定期演练与灾备依赖每周定时任务。

## 考虑过的替代方案

- **方案 B（GitHub Actions 构建镜像并推送 GHCR，VPS 仅拉取运行）**：可降低 VPS 构建时的 CPU/内存峰值，但需要额外维护镜像仓库凭据、`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` 等构建期 secret 传递以及镜像清理策略；单人站点在具备 ≥ 2GB 内存/Swap 的 VPS 上本地构建更简单直观。
- **把数据库备份放进图片桶的子前缀**：省去多建一个存储桶，但公有读桶一旦前缀暴露或权限配置失误就会直接泄露全站数据库备份，风险不可接受。
- **在 VPS 上改用 Nginx + Certbot**：需要自行维护证书续期 cron 与配置模板，不如 Caddy 开箱即用的自动 HTTPS 简洁。
- **使用第三方 SSH GitHub Action**：减少几行 shell 胶水，但增加第三方 action 供应链与版本维护面；原生 `ssh` + `known_hosts` 校验更可控。

## 后果

- 每次合入 `main` 且 CI 通过后自动触发一次串行生产部署，发版前自动完成数据库快照，降低了带 Prisma migration 发布的回滚风险。
- VPS 必须维持 ≥ 2GB 内存或配置足够 Swap，且首次上线前需在 GitHub Secrets、`.env.production`、`.env.backup`、COS 双桶及 systemd 定时器完成一次初始化配置（操作步骤见 [极简运维速查手册](../deployment-ops.md)）。
- 定时备份、发版前备份与图片防误删职责清晰分离，但需要在 COS 控制台分别为图片桶开启版本控制、为私有备份桶设置 90 天生命周期规则。
