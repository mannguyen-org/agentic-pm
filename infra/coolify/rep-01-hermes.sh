#!/usr/bin/env bash
# REP-01 · Tạo và cấu hình app pm-hermes (Hermes gateway, gửi báo cáo 18:00 qua Telegram).
#  0. Tạo app pm-hermes nếu chưa có: build Dockerfile gốc của hermes-agent ở commit ghim, không domain,
#     không preview, không healthcheck HTTP, entrypoint `... gateway run`. Không deploy.
#  1. Storage: volume /opt/data; file mount fetch_report.py, register-cron.sh (nội dung từ infra/hermes/)
#  2. Biến pm-hermes: tham chiếu {{environment.KEY}} tới Shared Variables của environment
#     (TELEGRAM_BOT_TOKEN, TELEGRAM_ALLOWED_USERS, TELEGRAM_HOME_CHANNEL, PM_REPORT_TOKEN), chỉ runtime;
#     PM_API=https://api-pm.<domain>; post-deployment chạy register-cron.sh
#  3. pm-api: CONSOLE_URL=https://pm.<domain>; MONTHLY_BUDGET_USD nếu shared var có
# Chạy lại được: cái đã đúng thì giữ. Không đọc, không in giá trị secret.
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
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HERMES_DIR="$HERE/../hermes"
PROJECT_NAME="${PROJECT_NAME:-agentic-pm}"
ENV_NAME="${ENV_NAME:-production}"
HERMES_NAME="${HERMES_NAME:-pm-hermes}"
API_NAME="${API_NAME:-pm-api}"
HERMES_REPO="${HERMES_REPO:-https://github.com/NousResearch/hermes-agent}"
HERMES_SHA="${HERMES_SHA:-c8a7fdd9ebfea1b02716675eb8968e48900bef53}"
SECRET_KEYS=(TELEGRAM_BOT_TOKEN TELEGRAM_ALLOWED_USERS TELEGRAM_HOME_CHANNEL PM_REPORT_TOKEN)
POST_DEPLOY="bash /opt/data/scripts/register-cron.sh"
ENTRYPOINT_OPT="--entrypoint '/opt/hermes/docker/entrypoint-dispatch.sh gateway run'"
SCRIPTS=(fetch_report.py register-cron.sh)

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

# ensure <app_uuid> <key> <value> <nhãn>: biến production (không preview), chỉ runtime
ensure() {
  local app="$1" key="$2" want="$3" show="$4" envs cur n body
  envs=$(api GET "/applications/$app/envs")
  cur=$(jq -r --arg k "$key" '[.[]|select(.key==$k and ((.is_preview // false)==false))][0].value // empty' <<<"$envs")
  n=$(jq -r --arg k "$key" '[.[]|select(.key==$k and ((.is_preview // false)==false))]|length' <<<"$envs")
  if [[ "$n" != 0 && "$cur" == "$want" ]]; then say "CÓ" "$show"; return; fi
  if [[ "$MODE" == plan ]]; then say "SẼ ĐẶT" "$show"; return; fi
  body=$(jq -nc --arg k "$key" --arg v "$want" '{key:$k,value:$v,is_preview:false,is_runtime:true,is_buildtime:false}')
  if [[ "$n" == 0 ]]; then api POST "/applications/$app/envs" "$body" >/dev/null
  else api PATCH "/applications/$app/envs" "$body" >/dev/null; fi
  say "ĐẶT" "$show"
}

echo "== REP-01 · chế độ: $MODE"
PROJECT_UUID=$(api GET /projects | jq -r --arg n "$PROJECT_NAME" '.[]|select(.name==$n)|.uuid' | head -1)
[[ -n "$PROJECT_UUID" ]] || { say "LỖI" "không thấy project $PROJECT_NAME"; exit 1; }
ENV_UUID=$(api GET "/projects/$PROJECT_UUID" | jq -r --arg n "$ENV_NAME" '.environments[]|select(.name==$n)|.uuid' | head -1)
APPS=$(api GET /applications)
API_UUID=$(jq -r --arg n "$API_NAME" '.[]|select(.name==$n)|.uuid' <<<"$APPS" | head -1)
HERMES_UUID=$(jq -r --arg n "$HERMES_NAME" '.[]|select(.name==$n)|.uuid' <<<"$APPS" | head -1)
[[ -n "$ENV_UUID" && -n "$API_UUID" ]] || { say "LỖI" "thiếu environment $ENV_NAME hoặc $API_NAME"; exit 1; }

# Shared Variables của environment: chỉ kiểm tên, không đọc giá trị
SHARED_KEYS=$(api GET "/projects/$PROJECT_UUID/environments/$ENV_NAME/envs" | jq -r '.[].key')
for KEY in "${SECRET_KEYS[@]}"; do
  grep -qx "$KEY" <<<"$SHARED_KEYS" ||
    { say "LỖI" "Shared Variable $KEY của environment $ENV_NAME chưa có (runbook REP-01 bước 1–2)"; exit 1; }
done
say "CÓ" "Shared Variables: ${SECRET_KEYS[*]}"

# 0. App
if [[ -z "$HERMES_UUID" ]]; then
  if [[ "$MODE" == plan ]]; then
    say "SẼ TẠO" "app $HERMES_NAME ($HERMES_REPO @ ${HERMES_SHA:0:7}, Dockerfile, không domain, không deploy)"
    say "SẼ ĐẶT" "storage, biến môi trường, post-deployment (chạy lại plan sau khi tạo để xem chi tiết)"
    echo "== Xong (plan)."
    exit 0
  fi
  API_APP=$(api GET "/applications/$API_UUID")
  SERVER_UUID=$(jq -r '.destination.server.uuid' <<<"$API_APP")
  DEST_UUID=$(jq -r '.destination.uuid' <<<"$API_APP")
  BODY=$(jq -nc --arg p "$PROJECT_UUID" --arg e "$ENV_UUID" --arg s "$SERVER_UUID" --arg d "$DEST_UUID" \
    --arg n "$HERMES_NAME" --arg r "$HERMES_REPO" --arg sha "$HERMES_SHA" --arg ep "$ENTRYPOINT_OPT" \
    --arg post "$POST_DEPLOY" '{
      project_uuid:$p, environment_uuid:$e, server_uuid:$s, destination_uuid:$d, name:$n,
      description:"REP-01 - Hermes gateway, báo cáo 18h qua Telegram",
      git_repository:$r, git_branch:"main", git_commit_sha:$sha, build_pack:"dockerfile",
      ports_exposes:"80", autogenerate_domain:false, is_auto_deploy_enabled:false,
      is_preview_deployments_enabled:false, health_check_enabled:false,
      custom_docker_run_options:$ep, post_deployment_command:$post, instant_deploy:false }')
  RES=$(api POST /applications/public "$BODY") || { say "LỖI" "tạo app: $RES"; exit 1; }
  HERMES_UUID=$(jq -r '.uuid' <<<"$RES")
  [[ -n "$HERMES_UUID" && "$HERMES_UUID" != null ]] || { say "LỖI" "tạo app thất bại"; exit 1; }
  say "TẠO" "app $HERMES_NAME ($HERMES_REPO @ ${HERMES_SHA:0:7}), chưa deploy"
else
  APP=$(api GET "/applications/$HERMES_UUID")
  for f in git_commit_sha custom_docker_run_options post_deployment_command; do
    case "$f" in
      git_commit_sha) WANT="$HERMES_SHA" ;;
      custom_docker_run_options) WANT="$ENTRYPOINT_OPT" ;;
      post_deployment_command) WANT="$POST_DEPLOY" ;;
    esac
    CUR=$(jq -r --arg f "$f" '.[$f] // empty' <<<"$APP")
    if [[ "$CUR" == "$WANT" ]]; then say "CÓ" "$HERMES_NAME $f"
    elif [[ "$MODE" == apply ]]; then
      api PATCH "/applications/$HERMES_UUID" "$(jq -nc --arg f "$f" --arg v "$WANT" '{($f):$v}')" >/dev/null
      say "ĐẶT" "$HERMES_NAME $f"
    else say "SẼ ĐẶT" "$HERMES_NAME $f (hiện: ${CUR:-chưa có})"; fi
  done
fi

# 1. Storage
ST=$(api GET "/applications/$HERMES_UUID/storages")
if jq -e '.persistent_storages[]|select(.mount_path=="/opt/data")' <<<"$ST" >/dev/null; then
  say "CÓ" "volume /opt/data"
elif [[ "$MODE" == apply ]]; then
  api POST "/applications/$HERMES_UUID/storages" \
    '{"type":"persistent","name":"pm-hermes-data","mount_path":"/opt/data"}' >/dev/null
  say "TẠO" "volume pm-hermes-data → /opt/data"
else say "SẼ TẠO" "volume pm-hermes-data → /opt/data"; fi

for S in "${SCRIPTS[@]}"; do
  MP="/opt/data/scripts/$S"
  WANT=$(cat "$HERMES_DIR/$S")
  CUR_UUID=$(jq -r --arg m "$MP" '[.file_storages[]|select(.mount_path==$m)][0].uuid // empty' <<<"$ST")
  CUR=$(jq -r --arg m "$MP" '[.file_storages[]|select(.mount_path==$m)][0].content // empty' <<<"$ST")
  if [[ -n "$CUR_UUID" && "$CUR" == "$WANT" ]]; then say "CÓ" "file $MP"
  elif [[ "$MODE" == plan ]]; then say "SẼ ĐẶT" "file $MP"
  elif [[ -z "$CUR_UUID" ]]; then
    api POST "/applications/$HERMES_UUID/storages" \
      "$(jq -nc --arg m "$MP" --rawfile c "$HERMES_DIR/$S" '{type:"file",mount_path:$m,content:$c}')" >/dev/null
    say "TẠO" "file $MP"
  else
    api PATCH "/applications/$HERMES_UUID/storages" \
      "$(jq -nc --arg u "$CUR_UUID" --rawfile c "$HERMES_DIR/$S" '{uuid:$u,type:"file",content:$c}')" >/dev/null
    say "ĐẶT" "file $MP (cập nhật nội dung)"
  fi
done

# 2. Biến pm-hermes
for KEY in "${SECRET_KEYS[@]}"; do
  ensure "$HERMES_UUID" "$KEY" "{{environment.$KEY}}" "$HERMES_NAME $KEY → {{environment.$KEY}}"
done
ensure "$HERMES_UUID" PM_API "https://api-pm.${ROOT_DOMAIN}" "$HERMES_NAME PM_API=https://api-pm.${ROOT_DOMAIN}"

# 3. pm-api
ensure "$API_UUID" CONSOLE_URL "https://pm.${ROOT_DOMAIN}" "$API_NAME CONSOLE_URL=https://pm.${ROOT_DOMAIN}"
if grep -qx MONTHLY_BUDGET_USD <<<"$SHARED_KEYS"; then
  ensure "$API_UUID" MONTHLY_BUDGET_USD "{{environment.MONTHLY_BUDGET_USD}}" \
    "$API_NAME MONTHLY_BUDGET_USD → {{environment.MONTHLY_BUDGET_USD}}"
else
  say "BỎ QUA" "MONTHLY_BUDGET_USD (chưa có Shared Variable: báo cáo không ghi '/ \$ngân sách')"
fi

echo "== Xong ($MODE). $HERMES_NAME chưa deploy; biến pm-api có hiệu lực ở lần deploy kế tiếp."
