#!/bin/sh
# Dựng allowlist từ biến môi trường rồi chạy Squid (foreground, không root, rootfs read-only).
#   EGRESS_ALLOWLIST  thay danh sách mặc định (cách nhau bởi dấu cách hoặc dấu phẩy)
#   EGRESS_EXTRA      thêm domain, ví dụ domain S3 public để upload artifact
# Chỉ nhận tên miền đầy đủ (ít nhất 2 nhãn, chữ thường). Không nhận wildcard, IP hay domain cấp 1.
set -eu

DEFAULT="api.anthropic.com github.com api.github.com codeload.github.com objects.githubusercontent.com raw.githubusercontent.com registry.npmjs.org pypi.org files.pythonhosted.org"
LIST=$(printf '%s %s' "${EGRESS_ALLOWLIST:-$DEFAULT}" "${EGRESS_EXTRA:-}" | tr ',' ' ')
OUT=/tmp/allowlist.txt
: > "$OUT"
for d in $LIST; do
  if ! printf '%s' "$d" | grep -Eq '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$'; then
    echo "egress: domain không hợp lệ trong allowlist: '$d' (không wildcard, không IP, chữ thường)" >&2
    exit 1
  fi
  grep -qxF "$d" "$OUT" || printf '%s\n' "$d" >> "$OUT"
done
[ -s "$OUT" ] || { echo "egress: allowlist rỗng" >&2; exit 1; }
echo "egress: allowlist $(wc -l < "$OUT") domain: $(tr '\n' ' ' < "$OUT")"
exec squid -N -f /etc/squid/squid.conf
