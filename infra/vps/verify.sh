#!/usr/bin/env bash
# INF-01 · Kiểm tra VPS sau khi bootstrap. Chạy bằng root: sudo bash verify.sh
# Không thay đổi gì trên server (trừ việc chạy và xoá container hello-world).
set -uo pipefail

DEPLOY_USER="${DEPLOY_USER:-deploy}"
TIMEZONE="${TIMEZONE:-Asia/Ho_Chi_Minh}"
fails=0

pass() { printf '\033[32mPASS\033[0m  %s\n' "$*"; }
fail() { printf '\033[31mFAIL\033[0m  %s\n' "$*"; fails=$((fails + 1)); }
warn() { printf '\033[33mWARN\033[0m  %s\n' "$*"; }
check() { local desc="$1"; shift; if "$@" &>/dev/null; then pass "$desc"; else fail "$desc"; fi; }

[[ $EUID -eq 0 ]] || { echo "Cần chạy bằng root (sudo)." >&2; exit 2; }

sshd_cfg=$(sshd -T 2>/dev/null)
sshd_has() { grep -qx "$1" <<< "$sshd_cfg"; }

# Cấu hình máy: chỉ cảnh báo
cpus=$(nproc)
mem_gb=$(awk '/MemTotal/ {printf "%d", $2/1024/1024 + 0.5}' /proc/meminfo)
disk_gb=$(df -BG --output=size / | tail -1 | tr -dc '0-9')
if (( cpus >= 4 && mem_gb >= 15 && disk_gb >= 150 )); then
  pass "Cấu hình máy: ${cpus} vCPU / ${mem_gb} GB RAM / ${disk_gb} GB disk"
else
  warn "Cấu hình máy dưới mức yêu cầu: ${cpus} vCPU / ${mem_gb} GB RAM / ${disk_gb} GB disk"
fi

check "Timezone = $TIMEZONE"               test "$(timedatectl show -p Timezone --value)" = "$TIMEZONE"
check "Đồng hồ đã đồng bộ NTP"              test "$(timedatectl show -p NTPSynchronized --value)" = "yes"
check "User $DEPLOY_USER tồn tại, thuộc group sudo" bash -c "id -nG $DEPLOY_USER | grep -qw sudo"
check "User $DEPLOY_USER có authorized_keys" test -s "$(getent passwd "$DEPLOY_USER" | cut -d: -f6)/.ssh/authorized_keys"
check "User $DEPLOY_USER KHÔNG thuộc group docker" bash -c "! id -nG $DEPLOY_USER | grep -qw docker"
check "root có authorized_keys (key Coolify)" test -s /root/.ssh/authorized_keys
check "SSH: PasswordAuthentication no"     sshd_has "passwordauthentication no"
check "SSH: KbdInteractiveAuthentication no" sshd_has "kbdinteractiveauthentication no"
check "SSH: PermitRootLogin prohibit-password" bash -c "grep -qxE 'permitrootlogin (prohibit-password|without-password)' <<< \"\$1\"" _ "$sshd_cfg"
check "UFW đang bật"                        bash -c "ufw status | grep -q '^Status: active'"
check "UFW mặc định chặn chiều vào"         bash -c "ufw status verbose | grep -q 'deny (incoming)'"
check "UFW có rule cho SSH 22/tcp"          bash -c "ufw status | grep -qE '^22(/tcp)? '"
check "fail2ban đang chạy"                  systemctl is-active --quiet fail2ban
check "unattended-upgrades đã bật"          grep -q 'Unattended-Upgrade "1"' /etc/apt/apt.conf.d/20auto-upgrades
check "Docker đang chạy"                    systemctl is-active --quiet docker
check "Docker compose plugin có sẵn"        docker compose version
check "Chạy được container hello-world"     docker run --rm hello-world

check "DOCKER-USER chặn port Coolify (8000, 6001-6002) từ Internet" bash -c "iptables -S DOCKER-USER | grep -q agentic-pm-block"
check "Unit agentic-pm-docker-firewall đã bật"  systemctl is-enabled --quiet agentic-pm-docker-firewall.service

published=$(docker ps --format '{{.Names}} {{.Ports}}' | grep -E '0\.0\.0\.0:|\[::\]:' || true)
if [[ -z "$published" ]]; then
  pass "Không container nào publish port ra Internet"
else
  warn "Container publish port (Docker bỏ qua UFW). Trên VPS dùng chung, Traefik/Coolify publish là bình thường, cần rà các port khác:"; echo "$published"
fi

echo
if (( fails == 0 )); then
  echo "VPS đạt mọi kiểm tra. Còn lại: các bước trong Coolify ở runbook INF-01."
else
  echo "$fails kiểm tra FAIL. Xem docs/runbook/INF-01-harden-vps.md mục 'Khi gặp sự cố'."
fi
exit $(( fails > 0 ))
