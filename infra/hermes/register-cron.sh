#!/usr/bin/env bash
# REP-01 · Chạy trong container pm-hermes sau mỗi lần deploy (Coolify Post-deployment command):
#   bash /opt/data/scripts/register-cron.sh
# 1. Ghi PM_API, PM_REPORT_TOKEN vào /opt/data/secrets/pm-report.env (600): Hermes lọc môi trường
#    của script cron, fetch_report.py đọc file này.
# 2. Tạo cron "pm-daily-report" 18:00 giờ VN, --no-agent: gửi nguyên văn stdout của
#    fetch_report.py tới Telegram (TELEGRAM_HOME_CHANNEL), không gọi LLM. Có rồi thì giữ nguyên.
# Không in giá trị token.
set -euo pipefail

HOME_DIR="${HERMES_HOME:-/opt/data}"
NAME="${REPORT_CRON_NAME:-pm-daily-report}"
SCHEDULE="${REPORT_CRON:-0 18 * * *}"
TZ_NAME="${REPORT_TZ:-Asia/Ho_Chi_Minh}"

for k in PM_API PM_REPORT_TOKEN TELEGRAM_BOT_TOKEN TELEGRAM_ALLOWED_USERS TELEGRAM_HOME_CHANNEL; do
  [[ -n "${!k:-}" ]] || { echo "register-cron: thiếu biến $k" >&2; exit 1; }
done
[[ -f "$HOME_DIR/scripts/fetch_report.py" ]] ||
  { echo "register-cron: thiếu $HOME_DIR/scripts/fetch_report.py (file mount)" >&2; exit 1; }

umask 077
mkdir -p "$HOME_DIR/secrets"
printf 'PM_API=%s\nPM_REPORT_TOKEN=%s\n' "$PM_API" "$PM_REPORT_TOKEN" >"$HOME_DIR/secrets/pm-report.env"
chmod 600 "$HOME_DIR/secrets/pm-report.env"
echo "register-cron: đã ghi secrets/pm-report.env"

# Cờ của `hermes cron create` chưa ổn định giữa các bản: kiểm trước, báo rõ nếu thiếu.
HELP=$(hermes cron create --help 2>&1 || true)
for flag in --no-agent --script --deliver --name; do
  grep -q -- "$flag" <<<"$HELP" ||
    { echo "register-cron: bản Hermes này không có cờ $flag cho 'cron create'" >&2; exit 1; }
done

if hermes cron list 2>/dev/null | grep -q -- "$NAME"; then
  echo "register-cron: cron $NAME đã có, giữ nguyên"
else
  TZ_FLAG=()
  grep -q -- "--timezone" <<<"$HELP" && TZ_FLAG=(--timezone "$TZ_NAME")
  hermes cron create "$SCHEDULE" --no-agent --script fetch_report.py \
    --deliver telegram --name "$NAME" "${TZ_FLAG[@]}"
  echo "register-cron: đã tạo cron $NAME [$SCHEDULE $TZ_NAME]"
fi
hermes cron list 2>/dev/null | grep -- "$NAME" || true
