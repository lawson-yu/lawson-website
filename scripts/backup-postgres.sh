#!/usr/bin/env bash
# 导出 PostgreSQL 归档，可选通过容器内置腾讯云 COS SDK 上传到私有备份桶。
# 未配置 COS_BACKUP_BUCKET 时只做本地备份，宿主机无需安装 coscli。

backup_postgres() (
  set -euo pipefail
  local cos_bucket=${COS_BACKUP_BUCKET:-}
  local cos_region=${COS_BACKUP_REGION:-na-siliconvalley}
  local cos_prefix=${COS_BACKUP_PREFIX:-lawson-website/postgres}
  local cos_secret_id=${COS_BACKUP_SECRET_ID:-}
  local cos_secret_key=${COS_BACKUP_SECRET_KEY:-}
  local retention=${BACKUP_RETENTION:-4}
  local directory=${BACKUP_DIR:-backups/postgres}

  if [[ ! "$retention" =~ ^[1-9][0-9]*$ ]]; then
    echo "BACKUP_RETENTION 必须是正整数" >&2
    exit 1
  fi
  mkdir -p "$directory"

  local stamp dump
  # EXIT 在函数局部变量释放后执行，临时路径留在当前子进程。
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  dump="$directory/lawson_website-$stamp.dump"
  tmp=$(mktemp "$directory/.lawson_website-XXXXXX")
  trap 'rm -f "$tmp"' EXIT

  "$@" exec -T postgres \
    sh -c 'pg_dump --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --format=custom' \
    >"$tmp"

  if [[ ! -s "$tmp" ]]; then
    echo "备份文件为空，已停止" >&2
    exit 1
  fi

  # 检查归档目录可读，再将备份发布为正式文件。
  "$@" exec -T postgres pg_restore --list <"$tmp" >/dev/null
  mv "$tmp" "$dump"
  echo "已导出 $dump"

  # 文件名中的 UTC 时间戳可直接排序；数组保留路径中的空格和换行。
  shopt -s nullglob
  local backups=("$directory"/lawson_website-*.dump)
  local remove_count=$((${#backups[@]} - retention))
  if ((remove_count > 0)); then
    rm -f -- "${backups[@]:0:remove_count}"
  fi

  if [[ -z "$cos_bucket" ]]; then
    echo "未配置 COS_BACKUP_BUCKET，跳过上传"
    exit 0
  fi

  if [[ -z "$cos_secret_id" || -z "$cos_secret_key" ]]; then
    echo "已配置 COS_BACKUP_BUCKET，但缺少 COS_BACKUP_SECRET_ID 或 COS_BACKUP_SECRET_KEY" >&2
    exit 1
  fi

  local abs_dir file_name
  abs_dir=$(cd "$directory" && pwd)
  file_name=$(basename "$dump")

  cos_env_file=$(mktemp "${TMPDIR:-/tmp}/.lawson-cos-env-XXXXXX")
  chmod 600 "$cos_env_file"
  trap 'rm -f "$tmp" "$cos_env_file"' EXIT
  {
    printf 'COS_BACKUP_BUCKET=%s\n' "$cos_bucket"
    printf 'COS_BACKUP_REGION=%s\n' "$cos_region"
    printf 'COS_BACKUP_PREFIX=%s\n' "$cos_prefix"
    printf 'COS_BACKUP_SECRET_ID=%s\n' "$cos_secret_id"
    printf 'COS_BACKUP_SECRET_KEY=%s\n' "$cos_secret_key"
  } >"$cos_env_file"

  # 仅上传本次成功生成的备份；云端保留策略由私有备份桶生命周期规则独立管理。
  "$@" --profile migration run --rm --no-deps -T \
    --env-file "$cos_env_file" \
    -v "$abs_dir:/backups:ro" \
    --entrypoint node \
    migrate scripts/cos-backup.mjs upload "/backups/$file_name"
)

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
  set -euo pipefail
  cd "$(dirname "$0")/.."
  source scripts/production-compose.sh
  if [[ -f .env.backup ]]; then
    set -a
    source .env.backup
    set +a
  fi
  backup_postgres production_compose
fi
