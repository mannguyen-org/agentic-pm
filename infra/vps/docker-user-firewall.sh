#!/usr/bin/env bash
# INF-01 · Chặn các port do Docker publish ra Internet mà không cần public.
#
# UFW (và có thể cả firewall của nhà cung cấp) không chặn được port do Docker publish,
# vì Docker DNAT traffic trước chain INPUT. Rule ở đây nằm trong chain DOCKER-USER,
# chỉ áp dụng cho traffic đi vào từ card mạng ra Internet. Traffic nội bộ giữa các container
# (ví dụ Traefik → coolify:8080) không bị ảnh hưởng.
#
# Cách dùng (root):
#   bash docker-user-firewall.sh install   # cài, áp dụng, tự áp dụng lại khi Docker hoặc VPS khởi động lại
#   bash docker-user-firewall.sh apply     # chỉ áp dụng rule (lần này)
#   bash docker-user-firewall.sh status    # xem rule đang có
#   bash docker-user-firewall.sh remove    # gỡ rule và systemd unit
#
# Biến môi trường:
#   BLOCK_TCP_PORTS  port/khoảng port TCP (phía host) cần chặn, cách nhau bởi dấu cách.
#                    Mặc định: "8000 6001:6002" (Coolify UI qua IP, realtime, terminal).
set -euo pipefail

BLOCK_TCP_PORTS="${BLOCK_TCP_PORTS:-8000 6001:6002}"
TAG="agentic-pm-block"
BIN=/usr/local/sbin/agentic-pm-docker-firewall
UNIT=/etc/systemd/system/agentic-pm-docker-firewall.service

log()  { printf '==> %s\n' "$*"; }
warn() { printf 'WARN: %s\n' "$*" >&2; }
die()  { printf 'LỖI: %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "Cần chạy bằng root."

ext_if() { ip route show default | awk '{print $5; exit}'; }

tools() {
  local t
  for t in iptables ip6tables; do
    command -v "$t" >/dev/null 2>&1 && echo "$t"
  done
}

flush_rules() {
  local ipt rule
  for ipt in $(tools); do
    "$ipt" -S DOCKER-USER >/dev/null 2>&1 || continue
    while read -r rule; do
      [[ -z "$rule" ]] && continue
      local -a args
      read -ra args <<< "${rule/#-A/-D}"
      "$ipt" "${args[@]}"
    done < <("$ipt" -S DOCKER-USER | grep -- "--comment $TAG" || true)
  done
}

apply_rules() {
  local ifc ipt port applied=0
  ifc=$(ext_if)
  [[ -n "$ifc" ]] || die "Không tìm thấy card mạng của default route."
  flush_rules
  for ipt in $(tools); do
    if ! "$ipt" -S DOCKER-USER >/dev/null 2>&1; then
      warn "$ipt: chưa có chain DOCKER-USER (Docker chưa chạy hoặc tắt $ipt), bỏ qua."
      continue
    fi
    for port in $BLOCK_TCP_PORTS; do
      # --ctorigdstport: port gốc client gọi tới (trước DNAT), tức port phía host.
      "$ipt" -I DOCKER-USER -i "$ifc" -p tcp -m conntrack --ctdir ORIGINAL --ctorigdstport "$port" \
        -m comment --comment "$TAG" -j DROP
    done
    applied=1
  done
  (( applied )) || die "Không áp dụng được rule nào."
  log "Đã chặn TCP [$BLOCK_TCP_PORTS] từ $ifc vào container."
}

status() {
  local ipt
  for ipt in $(tools); do
    echo "--- $ipt DOCKER-USER"
    "$ipt" -S DOCKER-USER 2>/dev/null | grep -- "--comment $TAG" || echo "(không có rule $TAG)"
  done
}

install_unit() {
  install -m 755 "$(readlink -f "$0")" "$BIN"
  cat > "$UNIT" <<EOF
[Unit]
Description=Agentic PM: chặn port Docker publish ra Internet (INF-01)
After=docker.service
PartOf=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
Environment="BLOCK_TCP_PORTS=$BLOCK_TCP_PORTS"
ExecStart=$BIN apply
ExecStop=$BIN flush

[Install]
WantedBy=docker.service
EOF
  systemctl daemon-reload
  systemctl enable agentic-pm-docker-firewall.service
  systemctl restart agentic-pm-docker-firewall.service
  log "Đã cài $UNIT, rule sẽ tự áp dụng lại khi Docker hoặc VPS khởi động lại."
  status
}

remove_unit() {
  systemctl disable --now agentic-pm-docker-firewall.service 2>/dev/null || true
  rm -f "$UNIT" "$BIN"
  systemctl daemon-reload
  flush_rules
  log "Đã gỡ rule và systemd unit."
}

case "${1:-}" in
  install) install_unit ;;
  apply)   apply_rules ;;
  flush)   flush_rules ;;
  status)  status ;;
  remove)  remove_unit ;;
  *) echo "Cách dùng: $0 {install|apply|status|remove}" >&2; exit 2 ;;
esac
