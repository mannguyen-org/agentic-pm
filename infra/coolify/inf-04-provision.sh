#!/usr/bin/env bash
# INF-04 · Tạo project agentic-pm trên Coolify: Postgres 16, Redis 7 (AOF), Garage (S3, ADR-002),
# Shared Variables cấp project, lịch backup Postgres 02:30 lên R2.
#
# Dùng:
#   COOLIFY_URL=https://<coolify-domain> [COOLIFY_TOKEN=...] ./inf-04-provision.sh plan    # mặc định, chỉ GET
#   COOLIFY_URL=https://<coolify-domain> [COOLIFY_TOKEN=...] ./inf-04-provision.sh apply   # tạo thật
#
# Idempotent: tìm theo tên, có rồi thì bỏ qua. Không in secret (URL có mật khẩu chỉ đi qua biến).
# Không chứa domain/IP: repo là public.
set -euo pipefail

MODE="${1:-plan}"
[[ "$MODE" == plan || "$MODE" == apply ]] || { echo "Dùng: $0 [plan|apply]" >&2; exit 2; }
: "${COOLIFY_URL:?Cần COOLIFY_URL, ví dụ https://coolify.example.com}"
API="${COOLIFY_URL%/}/api/v1"

PROJECT_NAME="${PROJECT_NAME:-agentic-pm}"
ENV_NAME="${ENV_NAME:-production}"
SERVER_NAME="${SERVER_NAME:-localhost}"
PG_NAME="agentic-pm-postgres"
REDIS_NAME="agentic-pm-redis"
GARAGE_NAME="agentic-pm-garage"
S3_STORAGE_NAME="${S3_STORAGE_NAME:-r2-offsite}"
S3_BUCKET_APP="${S3_BUCKET_APP:-artifacts}"
BACKUP_CRON="30 2 * * *"   # giờ server (Asia/Ho_Chi_Minh, xem INF-01)

AUTH=()
[[ -n "${COOLIFY_TOKEN:-}" ]] && AUTH=(-H "Authorization: Bearer ${COOLIFY_TOKEN}")

api() { # api METHOD PATH [JSON]
  local m="$1" p="$2" body="${3:-}"
  if [[ -n "$body" ]]; then
    curl -sS --fail-with-body -X "$m" "${AUTH[@]}" -H 'Content-Type: application/json' -d "$body" "$API$p"
  else
    curl -sS --fail-with-body -X "$m" "${AUTH[@]}" "$API$p"
  fi
}
say()  { printf '%-8s %s\n' "$1" "$2"; }
will() { if [[ "$MODE" == apply ]]; then say "TẠO" "$1"; else say "SẼ TẠO" "$1"; fi; }
b64()  { printf '%s' "$1" | base64 | tr -d '\n'; }

echo "== INF-04 · chế độ: $MODE · Coolify $(api GET /version)"

# --- Server ---------------------------------------------------------------
SERVER_UUID=$(api GET /servers | jq -r --arg n "$SERVER_NAME" '.[]|select(.name==$n)|.uuid' | head -1)
[[ -n "$SERVER_UUID" ]] || { say "LỖI" "không thấy server '$SERVER_NAME'"; exit 1; }
say "CÓ" "server $SERVER_NAME"

# --- Project + environment ------------------------------------------------
PROJECT_UUID=$(api GET /projects | jq -r --arg n "$PROJECT_NAME" '.[]|select(.name==$n)|.uuid' | head -1)
if [[ -z "$PROJECT_UUID" ]]; then
  will "project $PROJECT_NAME"
  if [[ "$MODE" == apply ]]; then
    PROJECT_UUID=$(api POST /projects "$(jq -nc --arg n "$PROJECT_NAME" '{name:$n,description:"Agentic PM Studio - control plane (INF-04)"}')" | jq -r .uuid)
  fi
else
  say "CÓ" "project $PROJECT_NAME"
fi

if [[ -n "$PROJECT_UUID" ]]; then
  if api GET "/projects/$PROJECT_UUID/environments" | jq -e --arg e "$ENV_NAME" '.[]|select(.name==$e)' >/dev/null; then
    say "CÓ" "environment $ENV_NAME"
  else
    will "environment $ENV_NAME"
    if [[ "$MODE" == apply ]]; then
      api POST "/projects/$PROJECT_UUID/environments" "$(jq -nc --arg e "$ENV_NAME" '{name:$e}')" >/dev/null
    fi
  fi
else
  will "environment $ENV_NAME"
fi

# --- Databases ------------------------------------------------------------
DBS=$(api GET /databases)
db_uuid() { jq -r --arg n "$1" '.[]|select(.name==$n)|.uuid' <<<"$DBS" | head -1; }

PG_UUID=$(db_uuid "$PG_NAME")
if [[ -z "$PG_UUID" ]]; then
  will "PostgreSQL 16 '$PG_NAME' (postgres:16-alpine, 1 GB RAM, 1 CPU, mật khẩu do Coolify sinh)"
  if [[ "$MODE" == apply ]]; then
    PG_UUID=$(api POST /databases/postgresql "$(jq -nc --arg s "$SERVER_UUID" --arg p "$PROJECT_UUID" --arg e "$ENV_NAME" --arg n "$PG_NAME" \
      '{server_uuid:$s,project_uuid:$p,environment_name:$e,name:$n,image:"postgres:16-alpine",postgres_db:"agentic_pm",
        limits_memory:"1g",limits_cpus:"1",is_public:false,instant_deploy:true}')" | jq -r .uuid)
  fi
else
  say "CÓ" "PostgreSQL $PG_NAME"
fi

REDIS_UUID=$(db_uuid "$REDIS_NAME")
if [[ -z "$REDIS_UUID" ]]; then
  will "Redis 7 '$REDIS_NAME' (redis:7-alpine, AOF everysec, 256 MB RAM, 0.5 CPU)"
  if [[ "$MODE" == apply ]]; then
    CONF=$(b64 $'appendonly yes\nappendfsync everysec\nmaxmemory-policy noeviction\n')
    REDIS_UUID=$(api POST /databases/redis "$(jq -nc --arg s "$SERVER_UUID" --arg p "$PROJECT_UUID" --arg e "$ENV_NAME" --arg n "$REDIS_NAME" --arg c "$CONF" \
      '{server_uuid:$s,project_uuid:$p,environment_name:$e,name:$n,image:"redis:7-alpine",redis_conf:$c,
        limits_memory:"256m",limits_cpus:"0.5",is_public:false,instant_deploy:true}')" | jq -r .uuid)
  fi
else
  say "CÓ" "Redis $REDIS_NAME"
fi

# --- Garage (one-click service, S3 API, ADR-002) -------------------------
GARAGE_UUID=$(api GET /services | jq -r --arg n "$GARAGE_NAME" '.[]|select(.name==$n)|.uuid' | head -1)
if [[ -z "$GARAGE_UUID" ]]; then
  will "Garage '$GARAGE_NAME' (one-click, single-node, bucket mặc định '$S3_BUCKET_APP')"
  if [[ "$MODE" == apply ]]; then
    GARAGE_UUID=$(api POST /services "$(jq -nc --arg s "$SERVER_UUID" --arg p "$PROJECT_UUID" --arg e "$ENV_NAME" --arg n "$GARAGE_NAME" \
      '{type:"garage",server_uuid:$s,project_uuid:$p,environment_name:$e,name:$n,instant_deploy:false,connect_to_docker_network:true}')" | jq -r .uuid)
    if api GET "/services/$GARAGE_UUID/envs" | jq -e '.[]|select(.key=="GARAGE_DEFAULT_BUCKET")' >/dev/null; then
      api PATCH "/services/$GARAGE_UUID/envs" "$(jq -nc --arg v "$S3_BUCKET_APP" '{key:"GARAGE_DEFAULT_BUCKET",value:$v}')" >/dev/null
    else
      api POST "/services/$GARAGE_UUID/envs" "$(jq -nc --arg v "$S3_BUCKET_APP" '{key:"GARAGE_DEFAULT_BUCKET",value:$v}')" >/dev/null
    fi
    api POST "/services/$GARAGE_UUID/start" >/dev/null
    say "KHỞI ĐỘNG" "Garage (bucket $S3_BUCKET_APP)"
  fi
else
  say "CÓ" "Garage $GARAGE_NAME"
fi
svc_env() { [[ -n "$GARAGE_UUID" ]] && api GET "/services/$GARAGE_UUID/envs" | jq -r --arg k "$1" '.[]|select(.key==$k)|(.real_value // .value) // empty' | head -1 || true; }

# --- Shared Variables cấp project ----------------------------------------
set_env() { # set_env KEY VALUE [comment]  (không in VALUE)
  local k="$1" v="$2" c="${3:-}"
  if [[ -z "$PROJECT_UUID" ]]; then will "shared var $k"; return; fi
  if api GET "/projects/$PROJECT_UUID/envs" | jq -e --arg k "$k" '.[]|select(.key==$k)' >/dev/null; then
    say "CÓ" "shared var $k"
  elif [[ "$MODE" == apply && -z "$v" ]]; then
    say "BỎ QUA" "shared var $k: chưa lấy được giá trị (chạy lại script sau)"
  else
    will "shared var $k"
    if [[ "$MODE" == apply ]]; then
      api POST "/projects/$PROJECT_UUID/envs" "$(jq -nc --arg k "$k" --arg v "$v" --arg c "$c" '{key:$k,value:$v,comment:$c,is_literal:true}')" >/dev/null
    fi
  fi
}
internal_url() { [[ -n "$1" ]] && api GET "/databases/$1" | jq -r '.internal_db_url // empty' || true; }

set_env DATABASE_URL "$(internal_url "$PG_UUID")" "INF-04: URL nội bộ Postgres"
set_env REDIS_URL "$(internal_url "$REDIS_UUID")" "INF-04: URL nội bộ Redis"
set_env S3_ENDPOINT "${GARAGE_UUID:+http://garage-$GARAGE_UUID:3900}" "INF-04: Garage S3 API nội bộ (ADR-002)"
set_env S3_BUCKET "$S3_BUCKET_APP" "INF-04"
set_env S3_REGION "garage" "INF-04: region của Garage"
set_env S3_FORCE_PATH_STYLE "true" "INF-04: Garage single-node cần path-style"
set_env S3_ACCESS_KEY "$(svc_env SERVICE_USER_GARAGE)" "INF-04: key mặc định của Garage (bucket artifacts)"
set_env S3_SECRET_KEY "$(svc_env SERVICE_PASSWORD_64_GARAGE)" "INF-04: secret mặc định của Garage"
say "TAY" "ANTHROPIC_API_KEY: PM nhập trên UI"

# --- Backup Postgres → R2 -------------------------------------------------
S3_UUID=$(api GET /s3-storages | jq -r --arg n "$S3_STORAGE_NAME" '.[]|select(.name==$n)|.uuid' | head -1)
if [[ -z "$S3_UUID" ]]; then
  say "CHỜ" "S3 storage '$S3_STORAGE_NAME' chưa có (PM tạo trên UI với key R2) → bỏ qua lịch backup"
elif [[ -z "$PG_UUID" ]]; then
  will "backup '$BACKUP_CRON' → $S3_STORAGE_NAME (giữ 14 ngày trên R2, 3 bản local)"
elif api GET "/databases/$PG_UUID/backups" | jq -e 'length>0' >/dev/null; then
  say "CÓ" "lịch backup Postgres"
else
  will "backup '$BACKUP_CRON' → $S3_STORAGE_NAME (giữ 14 ngày trên R2, 3 bản local) + chạy lần đầu"
  if [[ "$MODE" == apply ]]; then
    api POST "/databases/$PG_UUID/backups" "$(jq -nc --arg f "$BACKUP_CRON" --arg s "$S3_UUID" \
    '{frequency:$f,enabled:true,save_s3:true,s3_storage_uuid:$s,database_backup_retention_amount_locally:3,
      database_backup_retention_days_s3:14,missing_backup_notification_days:2,backup_now:true}')" >/dev/null
  fi
fi

echo "== Xong ($MODE)."
