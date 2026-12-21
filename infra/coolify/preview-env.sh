#!/usr/bin/env bash
# Preview theo PR đăng nhập được (sau UI-04):
#   1. pm-console (preview): API_PUBLIC_URL=https://api-pm-pr-{pr}.<domain>
#      ({pr} lấy từ tên miền console, xem apps/console/src/lib/config.ts)
#   2. pm-api (preview):     CORS_ORIGINS=https://pm.<domain>,https://pm-pr-*.<domain>
#      (* chỉ khớp số PR, xem apps/api/src/config/cors.ts)
#   3. pm-api (preview):     DATABASE_URL = cùng Postgres, database RIÊNG agentic_pm_preview.
#      Mọi PR preview dùng chung DB này; migration tự chạy (và tự tạo DB) khi container khởi động.
#      Không bao giờ trỏ preview vào DB production (DB-01).
# Production không đổi gì.
#
# Dùng:
#   COOLIFY_URL=https://<coolify-domain> ROOT_DOMAIN=<domain> [COOLIFY_TOKEN=...] ./preview-env.sh plan   # mặc định
#   COOLIFY_URL=https://<coolify-domain> ROOT_DOMAIN=<domain> [COOLIFY_TOKEN=...] ./preview-env.sh apply
#
# Idempotent. Không in giá trị DATABASE_URL.
set -euo pipefail

MODE="${1:-plan}"
[[ "$MODE" == plan || "$MODE" == apply ]] || { echo "Dùng: $0 [plan|apply]" >&2; exit 2; }
: "${COOLIFY_URL:?Cần COOLIFY_URL}"
: "${ROOT_DOMAIN:?Cần ROOT_DOMAIN}"
API="${COOLIFY_URL%/}/api/v1"
PREVIEW_DB="agentic_pm_preview"

AUTH=()
[[ -n "${COOLIFY_TOKEN:-}" ]] && AUTH=(-H "Authorization: Bearer ${COOLIFY_TOKEN}")
api() {
  local m="$1" p="$2" body="${3:-}"
  if [[ -n "$body" ]]; then
    curl -sS --fail-with-body -X "$m" "${AUTH[@]}" -H 'Content-Type: application/json' -d "$body" "$API$p"
  else
    curl -sS --fail-with-body -X "$m" "${AUTH[@]}" "$API$p"
  fi
}
say() { printf '%-8s %s\n' "$1" "$2"; }
uuid_of() { api GET "$1" | jq -r --arg n "$2" '.[]|select(.name==$n)|.uuid' | head -1; }

# set_preview <app_uuid> <app_name> <key> <value> <secret:0|1>
set_preview() {
  local app="$1" name="$2" key="$3" val="$4" secret="$5" shown cur
  shown="$val"; [[ "$secret" == 1 ]] && shown="(ẩn)"
  local envs exists
  envs=$(api GET "/applications/$app/envs")
  exists=$(jq -r --arg k "$key" '[.[]|select(.key==$k and .is_preview)]|length' <<<"$envs")
  cur=$(jq -r --arg k "$key" '[.[]|select(.key==$k and .is_preview)][0].value // empty' <<<"$envs")
  if [[ "$cur" == "$val" ]]; then say "CÓ" "$name (preview) $key=$shown"; return; fi
  local body
  body=$(jq -nc --arg k "$key" --arg v "$val" '{key:$k,value:$v,is_preview:true,is_literal:true}')
  if [[ "$MODE" == apply ]]; then
    if [[ "$exists" == 0 ]]; then api POST "/applications/$app/envs" "$body" >/dev/null
    else api PATCH "/applications/$app/envs" "$body" >/dev/null; fi
    say "ĐẶT" "$name (preview) $key=$shown"
  else
    say "SẼ ĐẶT" "$name (preview) $key=$shown"
  fi
}

echo "== Preview env · chế độ: $MODE"
API_UUID=$(uuid_of /applications pm-api)
CONSOLE_UUID=$(uuid_of /applications pm-console)
DB_UUID=$(uuid_of /databases agentic-pm-postgres)
[[ -n "$API_UUID" && -n "$CONSOLE_UUID" ]] || { say "LỖI" "thiếu app pm-api hoặc pm-console"; exit 1; }
[[ -n "$DB_UUID" ]] || { say "LỖI" "chưa có database agentic-pm-postgres"; exit 1; }

# 1 + 2: không bí mật
set_preview "$CONSOLE_UUID" pm-console API_PUBLIC_URL "https://api-pm-pr-{pr}.${ROOT_DOMAIN}" 0
set_preview "$API_UUID" pm-api CORS_ORIGINS "https://pm.${ROOT_DOMAIN},https://pm-pr-*.${ROOT_DOMAIN}" 0

# 3: DATABASE_URL preview = URL nội bộ, đổi tên database
DB_URL=$(api GET "/databases/$DB_UUID" | jq -r '.internal_db_url // empty')
[[ -n "$DB_URL" ]] || { say "LỖI" "không đọc được URL nội bộ của agentic-pm-postgres"; exit 1; }
PREVIEW_URL=$(sed -E "s#^([a-z]+://[^/]+)/[^?]*#\1/${PREVIEW_DB}#" <<<"$DB_URL")
if [[ "$PREVIEW_URL" == "$DB_URL" || "$PREVIEW_URL" != *"/${PREVIEW_DB}"* ]]; then
  say "LỖI" "không tạo được URL database preview (để tránh trỏ nhầm DB production)"; exit 1
fi
set_preview "$API_UUID" pm-api DATABASE_URL "$PREVIEW_URL" 1

say "TIẾP" "PR sau: preview tự migrate vào ${PREVIEW_DB}; tạo tài khoản PM một lần (runbook PREVIEW)"
echo "== Xong ($MODE)."
