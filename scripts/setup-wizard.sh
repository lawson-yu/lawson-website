#!/usr/bin/env bash
#
# 交互式部署与初始化向导：一步步引导完成首次上线或全新重装。
# 基于 /wizard 模板生成，并已将所有界面提示汉化为简体中文。

set -euo pipefail

# ──────────────────────────────────────────────────────────────────────────
# Wizard library: delightful, consistent UX, identical across every wizard.
# ──────────────────────────────────────────────────────────────────────────

if [[ -t 1 ]] && command -v tput >/dev/null 2>&1 && [[ "$(tput colors 2>/dev/null || echo 0)" -ge 8 ]]; then
  BOLD=$(tput bold || true); DIM=$(tput dim || printf '\033[2m'); RESET=$(tput sgr0 || true)
  BLUE=$(tput setaf 4 || true); GREEN=$(tput setaf 2 || true); YELLOW=$(tput setaf 3 || true)
else
  BOLD=""; DIM=""; RESET=""; BLUE=""; GREEN=""; YELLOW=""
fi

# Author sets this at the top of the stages section.
TOTAL_STAGES=0

_STAGE_INDEX=0
ENV_FILE="${ENV_FILE:-.env}"
WRITTEN_ENV=()    # KEYs written to ENV_FILE this run
WRITTEN_SECRET=() # secret NAMEs set this run
SKIPPED=()        # things we couldn't do (e.g. gh missing)

# _clear wipes the terminal so only the current step is on screen. No-op when
# output isn't a terminal, so piped logs stay readable.
_clear() {
  [[ -t 1 ]] || return 0
  if command -v tput >/dev/null 2>&1 && tput clear 2>/dev/null; then return 0; fi
  printf '\033[2J\033[3J\033[H'
}

# banner "Title" shows the opening frame: what this wizard does.
banner() {
  _clear
  printf '\n%s%s  %s%s\n' "$BOLD" "$BLUE" "$1" "$RESET"
  printf '%s  共 %s 个阶段%s\n\n' "$DIM" "$TOTAL_STAGES" "$RESET"
  printf '%s  你在浏览器里按提示点击，本向导会告诉你具体要做什么并保存你复制的值。\n' "$DIM"
  printf '  随时可以按 Ctrl-C 暂停，之后重新运行会自动记住已保存的配置。%s\n' "$RESET"
  pause "准备好开始了吗？按回车继续"
}

# stage "名称" 清屏并展示当前阶段进度。
stage() {
  _clear
  _STAGE_INDEX=$((_STAGE_INDEX + 1))
  printf '\n%s%s▸ 阶段 %s/%s · %s%s\n' \
    "$BOLD" "$BLUE" "$_STAGE_INDEX" "$TOTAL_STAGES" "$1" "$RESET"
}

# say "..." prints a plain instruction line.
say()  { printf '  %s\n' "$1"; }
# step "..." is a numbered-feeling action the human takes in the browser.
step() { printf '  %s•%s %s\n' "$BLUE" "$RESET" "$1"; }
note() { printf '  %s%s%s\n' "$DIM" "$1" "$RESET"; }
warn() { printf '  %s⚠ %s%s\n' "$YELLOW" "$1" "$RESET"; }

# open_url URL opens it in the human's browser, cross-platform incl. WSL.
open_url() {
  local url="$1"
  printf '  %s↗ 正在打开%s %s\n' "$GREEN" "$RESET" "$url"
  { if   command -v wslview     >/dev/null 2>&1; then wslview "$url"
    elif command -v explorer.exe >/dev/null 2>&1; then explorer.exe "$url"
    elif command -v xdg-open    >/dev/null 2>&1; then xdg-open "$url"
    elif command -v open        >/dev/null 2>&1; then open "$url"
    else false; fi
  } >/dev/null 2>&1 || warn "无法自动打开浏览器，请手动访问：$url"
}

# pause "提示" 等待用户确认手动操作完成。
pause() {
  printf '  %s%s%s ' "$DIM" "${1:-按回车继续}" "$RESET"
  read -r _ || true
}

# confirm "question" is a y/N gate; returns success on yes.
confirm() {
  local reply=""
  printf '  %s? %s [y/N] ' "$YELLOW" "$1"
  read -r reply || true
  [[ "$reply" =~ ^[Yy] ]]
}

# _existing KEY: current value of KEY in ENV_FILE, if any, with write_env's single
# quotes or a plain dotenv double-quoted value undone.
_existing() {
  [[ -f "$ENV_FILE" ]] || return 1
  local line value sq="'\\''"; line=$(grep -E "^${1}=" "$ENV_FILE" | tail -n1) || return 1
  value="${line#*=}"
  if [[ "$value" == \'*\' ]]; then value="${value:1:${#value}-2}"; value="${value//"$sq"/\'}"
  elif [[ "$value" == \"*\" ]]; then
    value="${value:1:${#value}-2}"
    [[ "$value" == *[\\\$\"]* ]] && return 1   # escapes, $ or ": can't decode safely; ask again
  fi
  printf '%s' "$value"
}

# ask KEY "Prompt" reads a value into $KEY. Offers the existing .env value as
# a default on re-runs (Enter keeps it). Visible input (non-secret), edited
# with Readline. Fails at EOF with no input.
ask() {
  local key="$1" prompt="$2" current input rc=0
  current=$(_existing "$key" || true)
  if [[ -n "$current" ]]; then
    printf '  %s%s%s %s[直接回车保留当前值]%s\n' "$BOLD" "$prompt" "$RESET" "$DIM" "$RESET"
  else
    printf '  %s%s%s\n' "$BOLD" "$prompt" "$RESET"
  fi
  read -e -r -p "  > " input || rc=1
  if (( rc )) && [[ -z "$input" ]]; then return 1; fi
  [[ -z "$input" && -n "$current" ]] && input="$current"
  printf -v "$key" '%s' "$input"
}

# ask_secret KEY "提示" 隐藏输入读取敏感信息。
ask_secret() {
  local key="$1" prompt="$2" current input rc=0
  current=$(_existing "$key" || true)
  if [[ -n "$current" ]]; then
    printf '  %s%s%s %s[直接回车保留当前值]%s ' "$BOLD" "$prompt" "$RESET" "$DIM" "$RESET"
  else
    printf '  %s%s%s ' "$BOLD" "$prompt" "$RESET"
  fi
  read -rs input || rc=1
  printf '\n'
  if (( rc )) && [[ -z "$input" ]]; then return 1; fi
  [[ -z "$input" && -n "$current" ]] && input="$current"
  printf -v "$key" '%s' "$input"
}

# write_env KEY VALUE upserts KEY='VALUE' into ENV_FILE (replaces any existing
# line) and sets $KEY. Idempotent. Creates ENV_FILE at mode 0600; writes through
# a symlink and keeps an existing file's mode.
write_env() {
  local key="$1" value="$2" tmp sq="'\\''"
  [[ -e "$ENV_FILE" ]] || (umask 077 && : > "$ENV_FILE")
  tmp=$(mktemp)
  grep -vE "^${key}=" "$ENV_FILE" > "$tmp" || true
  printf "%s='%s'\n" "$key" "${value//\'/$sq}" >> "$tmp"
  cat "$tmp" > "$ENV_FILE"
  rm -f "$tmp"
  printf -v "$key" '%s' "$value"
  WRITTEN_ENV+=("$key")
  printf '  %s✓ 已写入%s %s → %s\n' "$GREEN" "$RESET" "$key" "$ENV_FILE"
}

# set_secret NAME VALUE 通过 gh 写入 GitHub Actions 仓库 Secret。
set_secret() {
  local name="$1" value="$2"
  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    if printf '%s' "$value" | gh secret set "$name" >/dev/null 2>&1; then
      WRITTEN_SECRET+=("$name")
      printf '  %s✓ 已配置%s GitHub Secret：%s\n' "$GREEN" "$RESET" "$name"
      return
    fi
  fi
  SKIPPED+=("GitHub Secret ${name}（可稍后手动在仓库 Settings → Secrets 中添加，或执行：gh secret set ${name}）")
  warn "已跳过 GitHub Secret ${name}：未检测到已登录的 gh CLI，请稍后手动配置"
}

# set_var NAME VALUE 通过 gh 写入 GitHub Actions 仓库普通变量。
set_var() {
  local name="$1" value="$2"
  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    if gh variable set "$name" --body "$value" >/dev/null 2>&1; then
      printf '  %s✓ 已配置%s GitHub 变量：%s\n' "$GREEN" "$RESET" "$name"
      return
    fi
  fi
  SKIPPED+=("GitHub 变量 $name")
  warn "已跳过 GitHub 变量 ${name}：未检测到已登录的 gh CLI，请稍后手动配置"
}

# finish 清屏并展示本次配置完成总结。
finish() {
  _clear
  printf '\n%s%s  ✓ 初始化配置完成%s\n' "$BOLD" "$GREEN" "$RESET"
  (( ${#WRITTEN_ENV[@]} ))    && note "已写入 ${#WRITTEN_ENV[@]} 项环境变量：${WRITTEN_ENV[*]}"
  (( ${#WRITTEN_SECRET[@]} )) && note "已自动配置 ${#WRITTEN_SECRET[@]} 项 GitHub Secret：${WRITTEN_SECRET[*]}"
  if (( ${#SKIPPED[@]} )); then
    printf '\n'; warn "以下事项仍需稍后手动处理："
    for s in "${SKIPPED[@]}"; do note "  - $s"; done
  fi
  printf '\n'
}

# ──────────────────────────────────────────────────────────────────────────
# STAGES: author this section. One stage() per step the human takes.
# Replace the example below. Set TOTAL_STAGES to match the stages you write.
# Keep every stage inside run_wizard and the last line as is: bash then parses
# the whole file before the first prompt, so an edit mid-run can't break it.
# ──────────────────────────────────────────────────────────────────────────

run_wizard() {

cd "$(dirname "$0")/.."

TOTAL_STAGES=7
ENV_FILE=".env.production"

banner "Lawson Website · 全新重新部署与极简运维向导"

# ── Stage 1: VPS 连接与 GitHub Actions SSH Secrets ────────────────────────
stage "VPS 连接信息与 GitHub Actions Secrets"
say "先配置好本地和 GitHub Actions 连接 VPS 的免密 SSH，之后几乎不用再手动登服务器。"
note "提示：如果本地已安装并登录 GitHub CLI（gh auth login），本步骤会自动写入所有 GitHub Secrets。"
note "提示：如果你本机已经配好 ~/.ssh/config 别名（如 lawson_server），直接填入别名即可自动识别 IP/用户/端口并自动授权部署密钥。"

ask VPS_SSH_ALIAS "本地已有 SSH 别名（例如 lawson_server；没有就直接回车留空）："

default_host=""
default_user="ubuntu"
default_port="22"
if [[ -n "$VPS_SSH_ALIAS" ]]; then
  ssh_cfg=$(ssh -G "$VPS_SSH_ALIAS" 2>/dev/null || true)
  default_host=$(awk '$1=="hostname"{print $2; exit}' <<<"$ssh_cfg")
  parsed_user=$(awk '$1=="user"{print $2; exit}' <<<"$ssh_cfg")
  parsed_port=$(awk '$1=="port"{print $2; exit}' <<<"$ssh_cfg")
  [[ -n "$parsed_user" ]] && default_user="$parsed_user"
  [[ -n "$parsed_port" ]] && default_port="$parsed_port"
  say "已从 SSH 别名 ${VPS_SSH_ALIAS} 读取到：${default_user}@${default_host}:${default_port}"
fi

if [[ -n "$default_host" ]]; then
  ask VPS_HOST "VPS 公网 IP 或主机名（留空默认 ${default_host}）："
  VPS_HOST="${VPS_HOST:-$default_host}"
else
  ask VPS_HOST "VPS 公网 IP 或主机名："
fi
ask VPS_USER "VPS 登录用户名（留空默认 ${default_user}）："
VPS_USER="${VPS_USER:-$default_user}"
ask VPS_PORT "SSH 端口（留空默认 ${default_port}）："
VPS_PORT="${VPS_PORT:-$default_port}"
ask VPS_APP_DIR "VPS 上的项目目录（留空默认 /opt/lawson-website）："
VPS_APP_DIR="${VPS_APP_DIR:-/opt/lawson-website}"

local_ssh_key="$HOME/.ssh/lawson_website_deploy"
if [[ ! -f "$local_ssh_key" ]]; then
  say "未检测到 GitHub Actions 专用无密码部署密钥，正在生成：$local_ssh_key"
  mkdir -p "$HOME/.ssh"
  chmod 700 "$HOME/.ssh"
  ssh-keygen -t ed25519 -N "" -C "lawson-website-deploy" -f "$local_ssh_key" >/dev/null
fi

deploy_ssh_ok() {
  ssh -i "$local_ssh_key" -p "$VPS_PORT" \
    -o BatchMode=yes \
    -o ConnectTimeout=8 \
    -o StrictHostKeyChecking=accept-new \
    "${VPS_USER}@${VPS_HOST}" true >/dev/null 2>&1
}

if deploy_ssh_ok; then
  printf '  %s✓ 检测到专用部署密钥已可直接免密连接 VPS%s\n' "$GREEN" "$RESET"
else
  auto_authorized=0
  if [[ -n "$VPS_SSH_ALIAS" ]] && ssh -o BatchMode=yes -o ConnectTimeout=8 "$VPS_SSH_ALIAS" true >/dev/null 2>&1; then
    say "检测到现有别名 ${VPS_SSH_ALIAS} 可直接连接，正在自动将部署公钥写入 VPS..."
    pub_key=$(cat "${local_ssh_key}.pub")
    if ssh -o BatchMode=yes "$VPS_SSH_ALIAS" \
      "mkdir -p ~/.ssh && chmod 700 ~/.ssh && touch ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys && grep -qxF $(printf '%q' "$pub_key") ~/.ssh/authorized_keys || printf '%s\n' $(printf '%q' "$pub_key") >> ~/.ssh/authorized_keys"; then
      if deploy_ssh_ok; then
        auto_authorized=1
        printf '  %s✓ 已通过 %s 自动完成部署密钥授权并验证连通%s\n' "$GREEN" "$VPS_SSH_ALIAS" "$RESET"
      fi
    fi
  fi

  if (( auto_authorized == 0 )); then
    say "请确保以下公钥已添加到 VPS 的 ~/.ssh/authorized_keys 中："
    printf '\n  %s\n\n' "$(cat "${local_ssh_key}.pub")"
    step "可在新终端执行：ssh-copy-id -i ${local_ssh_key}.pub -p ${VPS_PORT} ${VPS_USER}@${VPS_HOST}"
    step "或者在腾讯云控制台点击「登录」打开网页终端，将上面那行公钥追加到 ~/.ssh/authorized_keys。"
    pause "公钥放好后，按回车测试免密连接并写入 GitHub Secrets"
    if deploy_ssh_ok; then
      printf '  %s✓ 部署密钥免密连接验证通过%s\n' "$GREEN" "$RESET"
    else
      warn "暂未测通免密连接，稍后仍会继续配置本地环境变量；你可修正公钥后再重跑本脚本。"
    fi
  fi
fi

known_hosts_entry=$(ssh-keyscan -p "$VPS_PORT" -H "$VPS_HOST" 2>/dev/null || true)
set_secret VPS_HOST "$VPS_HOST"
set_secret VPS_USER "$VPS_USER"
set_secret VPS_PORT "$VPS_PORT"
set_secret VPS_APP_DIR "$VPS_APP_DIR"
set_secret VPS_SSH_KEY "$(cat "$local_ssh_key")"
if [[ -n "$known_hosts_entry" ]]; then
  set_secret VPS_SSH_KNOWN_HOSTS "$known_hosts_entry"
else
  warn "未能通过 ssh-keyscan 获取主机指纹，请稍后手动配置 VPS_SSH_KNOWN_HOSTS。"
  SKIPPED+=("GitHub secret VPS_SSH_KNOWN_HOSTS")
fi
pause "阶段 1 完成，按回车进入下一阶段"

# ── Stage 2: 域名、站长邮箱与可选访问统计 ────────────────────────────────
stage "站点域名、站长邮箱与访问统计"
ENV_FILE=".env.production"
say "如果你已经把域名 A 记录解析到 ${VPS_HOST}，请填写正式域名（Caddy 会自动签发 HTTPS）。"
note "若暂时还没解析域名、想先用 IP 访问验证，APP_DOMAIN 直接留空按回车即可。"

ask APP_DOMAIN "站点域名（例如 lawson-codes.dev，可留空）："
if [[ -n "$APP_DOMAIN" ]]; then
  default_site_url="https://${APP_DOMAIN}"
else
  default_site_url="http://${VPS_HOST}"
fi
say "推导出的站点地址：$default_site_url"
ask SITE_URL "SITE_URL（留空使用 ${default_site_url}）："
SITE_URL="${SITE_URL:-$default_site_url}"
ask BETTER_AUTH_URL "BETTER_AUTH_URL（留空使用 ${SITE_URL}）："
BETTER_AUTH_URL="${BETTER_AUTH_URL:-$SITE_URL}"
ask ADMIN_EMAILS "站长登录邮箱 ADMIN_EMAILS（多个用逗号分隔）："
ask UMAMI_WEBSITE_ID "Umami 访问分析 ID（不用分析可直接回车留空）："

write_env APP_DOMAIN "$APP_DOMAIN"
write_env SITE_URL "$SITE_URL"
write_env BETTER_AUTH_URL "$BETTER_AUTH_URL"
write_env ADMIN_EMAILS "$ADMIN_EMAILS"
write_env UMAMI_WEBSITE_ID "$UMAMI_WEBSITE_ID"

# ── Stage 3: 腾讯云 COS 图片桶（公有读私有写） ───────────────────────────
stage "腾讯云 COS · 图片桶（公有读私有写）"
ENV_FILE=".env.production"
say "现在打开腾讯云 COS 控制台，确认或创建【图片桶】（专放网站媒体图片）。"
open_url "https://console.cloud.tencent.com/cos/bucket"
step "进入「存储桶列表」，确认图片桶已存在（没有就新建一个，地域推荐与 VPS 相同如硅谷 na-siliconvalley）。"
step "访问权限必须设为「公有读私有写」。"
step "进入图片桶 → 数据管理 →「版本控制」，确认已开启（防止后台误删图片）。"
step "确认对外访问域名（如 https://media.lawson-codes.dev 或桶默认访问域名）。"
step "进入访问管理 CAM → API 密钥管理，准备具备图片桶读写权限的 SecretId / SecretKey。"

ask COS_BUCKET "图片桶名称 COS_BUCKET（含 APPID 后缀，如 lawson-media-125xxx）："
ask COS_REGION "图片桶地域 COS_REGION（留空默认 na-siliconvalley）："
COS_REGION="${COS_REGION:-na-siliconvalley}"
ask MEDIA_PUBLIC_BASE_URL "图片公开访问前缀 MEDIA_PUBLIC_BASE_URL（如 https://media.lawson-codes.dev）："
ask COS_MEDIA_PREFIX "图片对象目录前缀 COS_MEDIA_PREFIX（留空默认 media）："
COS_MEDIA_PREFIX="${COS_MEDIA_PREFIX:-media}"
ask COS_SECRET_ID "图片桶 COS_SECRET_ID："
ask_secret COS_SECRET_KEY "图片桶 COS_SECRET_KEY（输入不回显）："

write_env MEDIA_DRIVER "cos"
write_env COS_BUCKET "$COS_BUCKET"
write_env COS_REGION "$COS_REGION"
write_env MEDIA_PUBLIC_BASE_URL "$MEDIA_PUBLIC_BASE_URL"
write_env COS_MEDIA_PREFIX "$COS_MEDIA_PREFIX"
write_env COS_SECRET_ID "$COS_SECRET_ID"
write_env COS_SECRET_KEY "$COS_SECRET_KEY"

# ── Stage 4: 腾讯云 COS 私有备份桶（私有读写 + 90 天过期） ───────────────
stage "腾讯云 COS · 私有备份桶（数据库备份专用）"
ENV_FILE=".env.backup"
say "接下来确认或创建第二个独立存储桶【备份桶】，专门存放 PostgreSQL 备份归档。"
warn "安全红线：绝对不要和上面的公有读图片桶混用，备份桶必须是「私有读写」！宿主机无需再装 coscli。"
open_url "https://console.cloud.tencent.com/cos/bucket"
step "确认存在独立的私有备份桶，访问权限为「私有读写」，不要绑定公开域名。"
step "进入备份桶 → 基础配置 →「生命周期」，添加规则：前缀 lawson-website/postgres/，90 天后自动删除。"
step "如暂不启用异地备份，下面 COS_BACKUP_BUCKET 直接留空按回车即可（仍会保留本地备份）。"

ask COS_BACKUP_BUCKET "私有备份桶名称 COS_BACKUP_BUCKET（留空跳过异地上传）："
ask COS_BACKUP_REGION "私有备份桶地域 COS_BACKUP_REGION（留空默认 na-siliconvalley）："
COS_BACKUP_REGION="${COS_BACKUP_REGION:-na-siliconvalley}"
ask COS_BACKUP_PREFIX "云端备份前缀 COS_BACKUP_PREFIX（留空默认 lawson-website/postgres）："
COS_BACKUP_PREFIX="${COS_BACKUP_PREFIX:-lawson-website/postgres}"
ask BACKUP_RETENTION "VPS 本地保留最近几份归档 BACKUP_RETENTION（留空默认 4）："
BACKUP_RETENTION="${BACKUP_RETENTION:-4}"

write_env COS_BACKUP_BUCKET "$COS_BACKUP_BUCKET"
write_env COS_BACKUP_REGION "$COS_BACKUP_REGION"
write_env COS_BACKUP_PREFIX "$COS_BACKUP_PREFIX"
write_env BACKUP_RETENTION "$BACKUP_RETENTION"

if [[ -n "$COS_BACKUP_BUCKET" ]]; then
  ask COS_BACKUP_SECRET_ID "私有备份桶 COS_BACKUP_SECRET_ID："
  ask_secret COS_BACKUP_SECRET_KEY "私有备份桶 COS_BACKUP_SECRET_KEY（输入不回显）："
  write_env COS_BACKUP_SECRET_ID "$COS_BACKUP_SECRET_ID"
  write_env COS_BACKUP_SECRET_KEY "$COS_BACKUP_SECRET_KEY"
fi

# ── Stage 5: 自动生成数据库密码与加密密钥 ────────────────────────────────
stage "自动生成数据库配置与强随机密钥"
ENV_FILE=".env.production"
say "本步骤会自动生成高强度随机密钥，避免手敲出错。已存在的密钥会被保留。"

pg_user=$(_existing POSTGRES_USER || true)
pg_user="${pg_user:-lawson}"
pg_db=$(_existing POSTGRES_DB || true)
pg_db="${pg_db:-lawson_website}"
pg_pass=$(_existing POSTGRES_PASSWORD || true)
if [[ -z "$pg_pass" || "$pg_pass" == "CHANGE_ME" ]]; then
  pg_pass=$(openssl rand -hex 20)
fi

auth_secret=$(_existing BETTER_AUTH_SECRET || true)
if [[ -z "$auth_secret" ]]; then
  auth_secret=$(openssl rand -base64 32)
fi

actions_key=$(_existing NEXT_SERVER_ACTIONS_ENCRYPTION_KEY || true)
if [[ -z "$actions_key" ]]; then
  actions_key=$(openssl rand -base64 32)
fi

db_url="postgresql://${pg_user}:${pg_pass}@postgres:5432/${pg_db}?schema=public"

write_env POSTGRES_USER "$pg_user"
write_env POSTGRES_PASSWORD "$pg_pass"
write_env POSTGRES_DB "$pg_db"
write_env DATABASE_URL "$db_url"
write_env BETTER_AUTH_SECRET "$auth_secret"
write_env NEXT_SERVER_ACTIONS_ENCRYPTION_KEY "$actions_key"

pause "本地 .env.production 和 .env.backup 已就绪，按回车进入远程部署"

# ── Stage 6: 远程初始化 VPS 并执行首次部署 ───────────────────────────────
stage "远程初始化 VPS 并完成首次部署"
repo_url=$(git remote get-url origin 2>/dev/null || true)
say "即将通过 SSH 登录 ${VPS_USER}@${VPS_HOST}:${VPS_PORT} 执行以下操作："
step "1. 检查并安装 Git 与 Docker Compose 插件（若尚未安装）"
step "2. 克隆或更新仓库 ${repo_url:-<origin>} 到 ${VPS_APP_DIR}"
step "3. 上传刚生成的 .env.production 与 .env.backup（权限 600）"
step "4. 执行 ./scripts/deploy.sh 完成镜像构建、建库迁移与启动"

if confirm "确认现在开始远程初始化并首次部署到 VPS 吗？"; then
  ssh_opts=(-i "$local_ssh_key" -p "$VPS_PORT" -o StrictHostKeyChecking=accept-new)
  remote_app_dir=$(printf '%q' "$VPS_APP_DIR")
  remote_repo_url=$(printf '%q' "$repo_url")

  ssh "${ssh_opts[@]}" "${VPS_USER}@${VPS_HOST}" \
    "APP_DIR=$remote_app_dir REPO_URL=$remote_repo_url bash -s" <<'REMOTE_BOOTSTRAP'
set -euo pipefail

if ! command -v git >/dev/null 2>&1; then
  sudo apt-get update -y
  sudo apt-get install -y git curl ca-certificates
fi

if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER" || true
fi

sudo mkdir -p "$APP_DIR"
sudo chown -R "$USER:$USER" "$APP_DIR"

if [[ -d "$APP_DIR/.git" ]]; then
  cd "$APP_DIR"
  git fetch origin main
  git checkout main
  git pull --ff-only origin main
else
  git clone "$REPO_URL" "$APP_DIR"
  cd "$APP_DIR"
  git checkout main
fi
REMOTE_BOOTSTRAP

  scp -i "$local_ssh_key" -P "$VPS_PORT" -o StrictHostKeyChecking=accept-new \
    .env.production .env.backup "${VPS_USER}@${VPS_HOST}:${VPS_APP_DIR}/"

  ssh "${ssh_opts[@]}" "${VPS_USER}@${VPS_HOST}" \
    "APP_DIR=$remote_app_dir bash -s" <<'REMOTE_DEPLOY'
set -euo pipefail
cd "$APP_DIR"
chmod 600 .env.production .env.backup
if docker compose version >/dev/null 2>&1; then
  ./scripts/deploy.sh
else
  sudo ./scripts/deploy.sh
fi
REMOTE_DEPLOY
else
  SKIPPED+=("远程初始化与首次部署（稍后可重新运行本脚本，或手动上传 .env 后执行 ./scripts/deploy.sh）")
fi

# ── Stage 7: 初始化站长密码与线上验收 ────────────────────────────────────
stage "初始化站长密码与线上验收"
first_admin_email="${ADMIN_EMAILS%%,*}"
say "最后一步：为站长账号（${first_admin_email:-你的站长邮箱}）设置后台登录密码。"
if [[ -n "$first_admin_email" ]] && confirm "现在通过 SSH 交互设置站长密码吗？"; then
  remote_app_dir=$(printf '%q' "$VPS_APP_DIR")
  remote_email=$(printf '%q' "$first_admin_email")
  ssh -t -i "$local_ssh_key" -p "$VPS_PORT" -o StrictHostKeyChecking=accept-new \
    "${VPS_USER}@${VPS_HOST}" \
    "cd $remote_app_dir && source scripts/production-compose.sh && production_compose --profile migration run --rm --entrypoint node migrate scripts/owner-password.mjs $remote_email"
else
  SKIPPED+=("初始化站长密码（见 docs/deployment-ops.md）")
fi

say "线上验收建议："
step "1. 访问 ${SITE_URL}/api/health 确认返回正常"
step "2. 打开 ${SITE_URL}/admin 登录站长后台，尝试上传一张测试图片确认 COS 图片桶畅通"
step "3. 打开 GitHub 仓库 → Actions →「运维与定时备份」→ 点击 Run workflow 选择 backup，验证异地备份畅通"
step "4. （强烈推荐）去 UptimeRobot 或 Better Stack 免费添加 ${SITE_URL}/api/health 拨测监控，网站异常第一时间收通知"
pause "确认已了解验收步骤，按回车完成向导"

finish
}

run_wizard "$@"; exit
