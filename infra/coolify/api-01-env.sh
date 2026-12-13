#!/usr/bin/env bash
# API-01 · Biến môi trường không bí mật cho pm-api: CORS_ORIGINS = Console production.
# (SOURCE_COMMIT do Coolify tự đặt lúc chạy; DATABASE_URL do db-01-api-db.sh quản lý.)
#
# Dùng:
#   COOLIFY_URL=https://<coolify-domain> ROOT_DOMAIN=<domain> [COOLIFY_TOKEN=...] ./api-01-env.sh plan   # mặc định
#   COOLIFY_URL=https://<coolify-domain> ROOT_DOMAIN=<domain> [COOLIFY_TOKEN=...] ./api-01-env.sh apply
set -euo pipefail

MODE="${1:-plan}"
[[ "$MODE" == plan || "$MODE" == apply ]] || { echo "Dùng: $0 [plan|apply]" >&2; exit 2; }
: "${COOLIFY_URL:?Cần COOLIFY_URL}"
: "${ROOT_DOMAIN:?Cần ROOT_DOMAIN}"
API="${COOLIFY_URL%/}/api/v1"
APP_NAME="pm-api"
CORS="https://pm.${ROOT_DOMAIN}"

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

echo "== API-01 · chế độ: $MODE"
APP_UUID=$(api GET /applications | jq -r --arg n "$APP_NAME" '.[]|select(.name==$n)|.uuid' | head -1)
[[ -n "$APP_UUID" ]] || { say "LỖI" "chưa có app $APP_NAME"; exit 1; }

CUR=$(api GET "/applications/$APP_UUID/envs" | jq -r '[.[]|select(.key=="CORS_ORIGINS" and (.is_preview|not))][0].value // empty')
if [[ "$CUR" == "$CORS" ]]; then
  say "CÓ" "CORS_ORIGINS=$CORS"
else
  BODY=$(jq -nc --arg v "$CORS" '{key:"CORS_ORIGINS",value:$v,is_preview:false,is_literal:true}')
  if [[ "$MODE" == apply ]]; then
    if [[ -z "$CUR" ]]; then api POST "/applications/$APP_UUID/envs" "$BODY" >/dev/null
    else api PATCH "/applications/$APP_UUID/envs" "$BODY" >/dev/null; fi
    say "ĐẶT" "CORS_ORIGINS=$CORS"
  else
    say "SẼ ĐẶT" "CORS_ORIGINS=$CORS"
  fi
fi
echo "== Xong ($MODE). Có hiệu lực ở lần deploy $APP_NAME kế tiếp."
