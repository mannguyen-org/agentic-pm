#!/usr/bin/env bash
# RUN-05 · Quản lý sandbox runner trên VPS bằng docker compose + systemd (ADR-004).
#
# Coolify 4.7.x tự gắn mạng của resource và `env_file: .env` vào mọi service của Docker Compose,
# làm runner có đường ra Internet và lộ secret sang các container khác. Vì vậy stack runner chạy
# ngoài Coolify, đúng như file infra/runner/docker-compose.yml đã kiểm trong CI.
#
# Cách dùng (root, trên VPS):
#   git clone https://github.com/mannguyen-org/agentic-pm /opt/agentic-pm-runner
#   bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh install   # lần đầu: tạo runner.env, systemd, deploy
#   bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh update     # lấy main mới nhất rồi deploy
#   bash .../runnerctl.sh update <tag|commit>                        # deploy một phiên bản cụ thể
#   bash .../runnerctl.sh deploy | verify | status | logs | stop | uninstall | check-env
#   bash .../runnerctl.sh eval <thư mục repo skills> --skill <tên> [tuỳ chọn eval.mjs]   # SKL-02
#
# Mỗi lần deploy đều chạy verify. Verify FAIL thì stack bị dừng (runner không nhận job).
#
# Biến môi trường (CI ghi đè; trên VPS để mặc định):
#   RUNNER_ENV_FILE       mặc định /etc/agentic-pm/runner.env
#   RUNNER_PROJECT        tên compose project, mặc định agentic-pm-runner
#   RUNNER_COMPOSE_FILES  danh sách file compose (tương đối với gốc repo), cách nhau bởi dấu cách
#   RUNNER_KEEP_ON_FAIL=1 verify FAIL vẫn giữ stack (để CI lấy log)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
ENV_FILE="${RUNNER_ENV_FILE:-/etc/agentic-pm/runner.env}"
PROJECT="${RUNNER_PROJECT:-agentic-pm-runner}"
COMPOSE_FILES="${RUNNER_COMPOSE_FILES:-infra/runner/docker-compose.yml}"
UNIT_NAME=agentic-pm-runner.service
UNIT_FILE="/etc/systemd/system/$UNIT_NAME"
SECRET_KEYS='RUNNER_TOKEN|REDIS_URL|RUNNER_REDIS_URL|CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY'

log()  { printf '==> %s\n' "$*"; }
pass() { printf 'PASS %s\n' "$*"; }
fail() { printf 'FAIL %s\n' "$*"; FAILED=1; }
die()  { printf 'LỖI: %s\n' "$*" >&2; exit 1; }

compose() {
  local args=(compose -p "$PROJECT" --env-file "$ENV_FILE") f
  for f in $COMPOSE_FILES; do args+=(-f "$REPO_DIR/$f"); done
  docker "${args[@]}" "$@"
}

need_root() { [[ $EUID -eq 0 ]] || die "cần chạy bằng root (sudo)"; }

# Giá trị của một biến trong ENV_FILE (dòng cuối thắng, bỏ dấu nháy bao ngoài). Không bao giờ in ra.
envval() {
  local v
  v="$(grep -E "^$1=" "$ENV_FILE" | tail -n 1 | cut -d= -f2- || true)"
  v="${v%\"}"; v="${v#\"}"; v="${v%\'}"; v="${v#\'}"
  printf '%s' "$v"
}

check_env() {
  [[ -f "$ENV_FILE" ]] || die "chưa có $ENV_FILE (chạy: runnerctl.sh install)"
  local errs=() k v perm
  if [[ "$ENV_FILE" == /etc/* ]]; then
    perm="$(stat -c '%U %a' "$ENV_FILE")"
    [[ "$perm" == "root 600" ]] || errs+=("$ENV_FILE phải thuộc root, quyền 600 (đang: $perm)")
  fi
  for k in RUNNER_TOKEN RUNNER_REDIS_URL API_UPSTREAM REDIS_UPSTREAM; do
    [[ -n "$(envval "$k")" ]] || errs+=("thiếu $k")
  done
  while IFS= read -r k; do
    errs+=("$k còn giá trị mẫu <...>")
  done < <(grep -E '^[A-Z_]+=.*<.*>' "$ENV_FILE" | cut -d= -f1 || true)
  local oauth api
  oauth="$(envval CLAUDE_CODE_OAUTH_TOKEN)"; api="$(envval ANTHROPIC_API_KEY)"
  if [[ -n "$oauth" && -n "$api" ]] || [[ -z "$oauth" && -z "$api" ]]; then
    errs+=("cần đúng một trong CLAUDE_CODE_OAUTH_TOKEN / ANTHROPIC_API_KEY")
  fi
  v="$(envval RUNNER_REDIS_URL)"
  [[ -z "$v" || "$v" =~ ^rediss?://([^@/]*@)?gateway:6379(/[0-9]+)?$ ]] \
    || errs+=("RUNNER_REDIS_URL phải trỏ tới gateway:6379 (runner chỉ thấy gateway)")
  for k in API_UPSTREAM REDIS_UPSTREAM; do
    v="$(envval "$k")"
    [[ -z "$v" || "$v" =~ ^[A-Za-z0-9._-]+:[0-9]+$ ]] || errs+=("$k phải có dạng <tên>:<cổng>")
  done
  if ((${#errs[@]})); then
    printf 'LỖI trong %s:\n' "$ENV_FILE" >&2
    printf '  - %s\n' "${errs[@]}" >&2
    exit 1
  fi
  log "runner.env hợp lệ"
}

# Kiểm từ phía host: mạng, secret, docker.sock, user. Sau đó kiểm từ trong runner (verify-sandbox).
verify() {
  FAILED=0
  local svc id nets want mounts
  for svc in runner postgres-test redis-test; do
    id="$(compose ps -q "$svc")"
    [[ -n "$id" ]] || { fail "$svc không chạy"; continue; }
    nets="$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$id")"
    want="${PROJECT}_sandbox "
    if [[ "$nets" == "$want" ]]; then pass "$svc chỉ ở mạng ${PROJECT}_sandbox"
    else fail "$svc ở các mạng: $nets(chỉ được ${PROJECT}_sandbox)"; fi
  done
  for svc in egress gateway postgres-test redis-test; do
    id="$(compose ps -q "$svc")"
    [[ -n "$id" ]] || { fail "$svc không chạy"; continue; }
    if docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$id" | grep -qE "^($SECRET_KEYS)="; then
      fail "$svc có biến secret của runner"
    else pass "$svc không có secret của runner"; fi
  done
  for id in $(compose ps -q); do
    mounts="$(docker inspect -f '{{range .Mounts}}{{.Source}} {{end}}' "$id")"
    if [[ "$mounts" == *docker.sock* ]]; then fail "$(docker inspect -f '{{.Name}}' "$id") mount docker.sock"; fi
  done
  id="$(compose ps -q runner)"
  if [[ -n "$id" ]]; then
    if [[ "$(docker inspect -f '{{.Config.User}}' "$id")" == node ]]; then pass "runner chạy bằng user node"
    else fail "runner không chạy bằng user node"; fi
    local forbidden exec_args=(-T)
    forbidden="$(envval VERIFY_FORBIDDEN)"
    [[ -n "$forbidden" ]] && exec_args+=(-e "VERIFY_FORBIDDEN=$forbidden")
    compose exec "${exec_args[@]}" runner node dist/verify-sandbox.js || FAILED=1
  fi
  if ((FAILED)); then printf '\nSandbox KHÔNG đạt.\n'; return 1; fi
  printf '\nSandbox đạt (host + trong runner).\n'
}

deploy() {
  check_env
  docker network inspect coolify >/dev/null 2>&1 || die "không thấy mạng docker 'coolify' (Coolify chưa chạy?)"
  log "build + khởi động stack ($PROJECT, commit $(git -C "$REPO_DIR" rev-parse --short HEAD 2>/dev/null || echo '?'))"
  compose up -d --build --remove-orphans --wait --wait-timeout 300
  log "kiểm cách ly"
  if ! verify; then
    if [[ "${RUNNER_KEEP_ON_FAIL:-0}" == 1 ]]; then return 1; fi
    log "dừng stack vì verify FAIL"
    compose stop
    return 1
  fi
}

update() {
  local ref="${1:-origin/main}"
  [[ -z "$(git -C "$REPO_DIR" status --porcelain)" ]] || die "$REPO_DIR có thay đổi chưa commit, không cập nhật"
  log "git fetch"
  git -C "$REPO_DIR" fetch --quiet --tags origin
  git -C "$REPO_DIR" checkout --quiet --detach "$ref"
  log "đang ở $(git -C "$REPO_DIR" log -1 --format='%h %s')"
  deploy
}

install_unit() {
  local docker_bin
  docker_bin="$(command -v docker)"
  cat > "$UNIT_FILE" <<EOF
# RUN-05 · Sinh bởi infra/runner/runnerctl.sh install. Không sửa tay.
[Unit]
Description=Agentic PM sandbox runner (RUN-05)
Requires=docker.service
After=docker.service network-online.target
Wants=network-online.target

[Service]
Type=oneshot
RemainAfterExit=yes
WorkingDirectory=$REPO_DIR
ExecStart=$docker_bin compose -p $PROJECT --env-file $ENV_FILE -f $REPO_DIR/infra/runner/docker-compose.yml up -d --wait --wait-timeout 300
ExecStop=$docker_bin compose -p $PROJECT --env-file $ENV_FILE -f $REPO_DIR/infra/runner/docker-compose.yml stop
TimeoutStartSec=600

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable --quiet "$UNIT_NAME"
  log "đã cài $UNIT_FILE (tự chạy lại khi VPS khởi động)"
}

do_install() {
  need_root
  command -v docker >/dev/null || die "chưa có docker"
  docker compose version >/dev/null 2>&1 || die "chưa có docker compose plugin"
  if [[ ! -f "$ENV_FILE" ]]; then
    install -d -m 700 -o root -g root "$(dirname "$ENV_FILE")"
    install -m 600 -o root -g root "$SCRIPT_DIR/runner.env.example" "$ENV_FILE"
    log "đã tạo $ENV_FILE từ mẫu"
    printf '\nBước tiếp: điền giá trị thật rồi chạy lại lệnh install:\n  sudo nano %s\n' "$ENV_FILE"
    exit 0
  fi
  check_env
  install_unit
  deploy
  log "xong. Xem: runnerctl.sh status | logs"
}

# SKL-02: chấm skill bằng Claude trong image runner (cùng tài khoản Claude, egress, non-root).
# Thư mục skills mount chỉ đọc; workspace eval nằm trong /tmp của container, xoá khi xong.
run_eval() {
  local dir="${1:-}"
  [[ -n "$dir" && -f "$dir/scripts/eval.mjs" ]] || die "cần thư mục repo agentic-pm-skills có scripts/eval.mjs"
  dir="$(cd "$dir" && pwd)"
  shift
  check_env
  compose run --rm --no-deps -v "$dir:/skills:ro" -w /tmp runner \
    node /skills/scripts/eval.mjs --root /skills "$@"
}

case "${1:-}" in
  install)   do_install ;;
  update)    need_root; update "${2:-}" ;;
  deploy)    deploy ;;
  verify)    verify ;;
  check-env) check_env ;;
  status)    compose ps; systemctl is-enabled "$UNIT_NAME" 2>/dev/null || true ;;
  logs)      compose logs --no-color --timestamps --tail "${2:-200}" ${3:+"$3"} ;;
  stop)      compose stop ;;
  eval)      shift; run_eval "$@" ;;
  uninstall)
    need_root
    systemctl disable --now --quiet "$UNIT_NAME" 2>/dev/null || true
    rm -f "$UNIT_FILE"; systemctl daemon-reload
    compose down -v
    log "đã gỡ stack và systemd unit (giữ $ENV_FILE)" ;;
  *) sed -n '2,22p' "$0"; exit 2 ;;
esac
