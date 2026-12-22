#!/usr/bin/env bash
# SCH-01 · Lịch chạy job của pm-api bằng Coolify Scheduled Tasks (lựa chọn 1a + 5a).
# Mỗi task chạy `node dist/cli.js <job>` ngay trong container pm-api (dùng DB, Redis của nó,
# không cần token). Giờ theo múi giờ server Coolify (Asia/Ho_Chi_Minh).
# Cron phải khớp JOB_CRON trong packages/shared/src/scheduler.ts (test api kiểm tra).
# Chạy lại nhiều lần được: task đã có (cùng tên) thì chỉ sửa nếu khác, không tạo trùng.
#
# Dùng:
#   COOLIFY_URL=https://<coolify-domain> [COOLIFY_TOKEN=...] ./sch-01-schedules.sh plan   # mặc định
#   COOLIFY_URL=https://<coolify-domain> [COOLIFY_TOKEN=...] ./sch-01-schedules.sh apply
set -euo pipefail

MODE="${1:-plan}"
[[ "$MODE" == plan || "$MODE" == apply ]] || { echo "Dùng: $0 [plan|apply]" >&2; exit 2; }
: "${COOLIFY_URL:?Cần COOLIFY_URL}"
API="${COOLIFY_URL%/}/api/v1"
APP_NAME="${APP_NAME:-pm-api}"
TIMEOUT_SEC="${TIMEOUT_SEC:-3600}"

# job|cron  (tên task trên Coolify = tên job)
JOBS=(
  "daily-run|0 8 * * *"
  "rework-run|0 13 * * *"
  "watchdog|*/15 * * * *"
  "nightly-scan|0 2 * * *"
)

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

echo "== SCH-01 · chế độ: $MODE"
APP_UUID=$(api GET /applications | jq -r --arg n "$APP_NAME" '.[]|select(.name==$n)|.uuid' | head -1)
[[ -n "$APP_UUID" ]] || { say "LỖI" "không thấy app $APP_NAME"; exit 1; }
EXISTING=$(api GET "/applications/$APP_UUID/scheduled-tasks")

for entry in "${JOBS[@]}"; do
  NAME="${entry%%|*}"
  CRON="${entry#*|}"
  CMD="node dist/cli.js $NAME"
  WANT=$(jq -nc --arg n "$NAME" --arg c "$CMD" --arg f "$CRON" --argjson t "$TIMEOUT_SEC" \
    '{name:$n,command:$c,frequency:$f,timeout:$t,enabled:true}')
  CUR=$(jq -c --arg n "$NAME" '[.[]|select(.name==$n)][0] // empty' <<<"$EXISTING")
  if [[ -z "$CUR" ]]; then
    say "TẠO" "$NAME  [$CRON]  $CMD"
    [[ "$MODE" == apply ]] && api POST "/applications/$APP_UUID/scheduled-tasks" "$WANT" >/dev/null
    continue
  fi
  SAME=$(jq -r --argjson w "$WANT" \
    '(.command==$w.command and .frequency==$w.frequency and (.enabled // true)==true)' <<<"$CUR")
  if [[ "$SAME" == true ]]; then
    say "GIỮ" "$NAME  [$CRON]"
  else
    say "SỬA" "$NAME  [$(jq -r .frequency <<<"$CUR")] → [$CRON]  $CMD"
    TASK_UUID=$(jq -r .uuid <<<"$CUR")
    [[ "$MODE" == apply ]] &&
      api PATCH "/applications/$APP_UUID/scheduled-tasks/$TASK_UUID" "$WANT" >/dev/null
  fi
done

[[ "$MODE" == plan ]] && echo "(plan: chưa đổi gì; chạy lại với 'apply')"
echo "== xong"
