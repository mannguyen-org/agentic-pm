#!/usr/bin/env bash
# REP-01 · Cấu hình biến môi trường cho báo cáo Telegram (sau khi PM tạo app pm-hermes, xem runbook).
#  1. pm-hermes: chép TELEGRAM_BOT_TOKEN, TELEGRAM_ALLOWED_USERS, TELEGRAM_HOME_CHANNEL, PM_REPORT_TOKEN
#     từ shared vars của project; PM_API=https://api-pm.<domain>; Post-deployment command chạy register-cron.sh
#  2. pm-api (production): CONSOLE_URL=https://pm.<domain>; MONTHLY_BUDGET_USD nếu có trong shared vars
# Chạy lại được: biến đã đúng thì giữ. Không in giá trị secret; chỉ báo tên biến và trạng thái.
#
# Dùng:
#   COOLIFY_URL=https://<coolify-domain> ROOT_DOMAIN=<domain> [COOLIFY_TOKEN=...] ./rep-01-hermes.sh plan   # mặc định
#   COOLIFY_URL=https://<coolify-domain> ROOT_DOMAIN=<domain> [COOLIFY_TOKEN=...] ./rep-01-hermes.sh apply
set -euo pipefail

MODE="${1:-plan}"
[[ "$MODE" == plan || "$MODE" == apply ]] || { echo "Dùng: $0 [plan|apply]" >&2; exit 2; }
: "${COOLIFY_URL:?Cần COOLIFY_URL}"
: "${ROOT_DOMAIN:?Cần ROOT_DOMAIN}"
API="${COOLIFY_URL%/}/api/v1"
PROJECT_NAME="${PROJECT_NAME:-agentic-pm}"
HERMES_NAME="${HERMES_NAME:-pm-hermes}"
API_NAME="${API_NAME:-pm-api}"
SECRET_KEYS=(TELEGRAM_BOT_TOKEN TELEGRAM_ALLOWED_USERS TELEGRAM_HOME_CHANNEL PM_REPORT_TOKEN)
POST_DEPLOY="bash /opt/data/scripts/register-cron.sh"

AUTH=()
[[ -n "${COOLIFY_TOKEN:-}" ]] && AUTH=(-H "Authorization: Bearer ${COOLIFY_TOKEN}")
api() {
  local m="$1" p="$2" body="${3:-}"
  if [[ -n "$body" ]]; then
    printf '%s' "$body" | curl -sS --fail-with-body -X "$m" "${AUTH[@]}" \
      -H 'Content-Type: application/json' --data-binary @- "$API$p"
  else
    curl -sS --fail-with-body -X "$m" "${AUTH[@]}" "$API$p"
  fi
}
say() { printf '%-9s %s\n' "$1" "$2"; }
shared() { jq -r --arg k "$1" '[.[]|select(.key==$k)][0].value // empty' <<<"$SHARED"; }

# ensure <app_uuid> <key> <value> <nhãn hiển thị>: biến production (không phải preview)
ensure() {
  local app="$1" key="$2" want="$3" show="$4" envs cur n body
  envs=$(api GET "/applications/$app/envs")
  cur=$(jq -r --arg k "$key" '[.[]|select(.key==$k and ((.is_preview // false)==false))][0].value // empty' <<<"$envs")
  n=$(jq -r --arg k "$key" '[.[]|select(.key==$k and ((.is_preview // false)==false))]|length' <<<"$envs")
  if [[ "$n" != 0 && "$cur" == "$want" ]]; then say "CÓ" "$show"; return; fi
  if [[ "$MODE" == plan ]]; then say "SẼ ĐẶT" "$show"; return; fi
  body=$(jq -nc --arg k "$key" --arg v "$want" '{key:$k,value:$v,is_preview:false,is_literal:true}')
  if [[ "$n" == 0 ]]; then api POST "/applications/$app/envs" "$body" >/dev/null
  else api PATCH "/applications/$app/envs" "$body" >/dev/null; fi
  say "ĐẶT" "$show"
}

echo "== REP-01 · chế độ: $MODE"
PROJECT_UUID=$(api GET /projects | jq -r --arg n "$PROJECT_NAME" '.[]|select(.name==$n)|.uuid' | head -1)
APPS=$(api GET /applications)
HERMES_UUID=$(jq -r --arg n "$HERMES_NAME" '.[]|select(.name==$n)|.uuid' <<<"$APPS" | head -1)
API_UUID=$(jq -r --arg n "$API_NAME" '.[]|select(.name==$n)|.uuid' <<<"$APPS" | head -1)
[[ -n "$PROJECT_UUID" && -n "$API_UUID" ]] || { say "LỖI" "thiếu project/$API_NAME"; exit 1; }
[[ -n "$HERMES_UUID" ]] || { say "LỖI" "chưa có app $HERMES_NAME (tạo theo runbook REP-01 bước 3)"; exit 1; }
SHARED=$(api GET "/projects/$PROJECT_UUID/envs")

# 1. pm-hermes
for KEY in "${SECRET_KEYS[@]}"; do
  V=$(shared "$KEY")
  [[ -n "$V" ]] || { say "LỖI" "shared var $KEY của project rỗng (runbook REP-01 bước 1–2)"; exit 1; }
  ensure "$HERMES_UUID" "$KEY" "$V" "$HERMES_NAME $KEY"
done
ensure "$HERMES_UUID" PM_API "https://api-pm.${ROOT_DOMAIN}" "$HERMES_NAME PM_API=https://api-pm.${ROOT_DOMAIN}"

CUR_POST=$(api GET "/applications/$HERMES_UUID" | jq -r '.post_deployment_command // empty')
if [[ "$CUR_POST" == "$POST_DEPLOY" ]]; then
  say "CÓ" "$HERMES_NAME post-deployment: $POST_DEPLOY"
elif [[ "$MODE" == apply ]]; then
  api PATCH "/applications/$HERMES_UUID" "$(jq -nc --arg c "$POST_DEPLOY" '{post_deployment_command:$c}')" >/dev/null
  say "ĐẶT" "$HERMES_NAME post-deployment: $POST_DEPLOY"
else
  say "SẼ ĐẶT" "$HERMES_NAME post-deployment: $POST_DEPLOY (hiện: ${CUR_POST:-chưa có})"
fi

# 2. pm-api
ensure "$API_UUID" CONSOLE_URL "https://pm.${ROOT_DOMAIN}" "$API_NAME CONSOLE_URL=https://pm.${ROOT_DOMAIN}"
BUDGET=$(shared MONTHLY_BUDGET_USD)
if [[ -n "$BUDGET" ]]; then
  ensure "$API_UUID" MONTHLY_BUDGET_USD "$BUDGET" "$API_NAME MONTHLY_BUDGET_USD=$BUDGET"
else
  say "BỎ QUA" "MONTHLY_BUDGET_USD (chưa có trong shared vars: báo cáo không ghi '/ \$ngân sách')"
fi

echo "== Xong ($MODE). Biến có hiệu lực ở lần deploy kế tiếp của từng app."
