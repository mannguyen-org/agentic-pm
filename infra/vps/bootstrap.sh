#!/usr/bin/env bash
# INF-01 · Harden VPS (máy duy nhất, ADR-001) cho Agentic PM Studio.
#
# Chạy bằng root trên Ubuntu 22.04/24.04 mới cài. Chạy lại nhiều lần vẫn an toàn.
# Hướng dẫn đầy đủ: docs/runbook/INF-01-harden-vps.md
#
# Biến môi trường:
#   ADMIN_PUBKEY    (bắt buộc) public key của PM, dùng để đăng nhập user deploy
#   COOLIFY_PUBKEY  (bắt buộc) public key của Coolify (Keys & Tokens → "localhost's key"), dùng để đăng nhập root
#   SSH_ALLOW_FROM  (tuỳ chọn) danh sách IP/CIDR được SSH, cách nhau bởi dấu phẩy.
#                   Để trống = mọi IP. Để trống nếu IP của bạn là IP động.
#   DEPLOY_USER     (tuỳ chọn, mặc định: deploy)
#   TIMEZONE        (tuỳ chọn, mặc định: Asia/Ho_Chi_Minh)
set -euo pipefail

DEPLOY_USER="${DEPLOY_USER:-deploy}"
TIMEZONE="${TIMEZONE:-Asia/Ho_Chi_Minh}"
ADMIN_PUBKEY="${ADMIN_PUBKEY:-}"
COOLIFY_PUBKEY="${COOLIFY_PUBKEY:-}"
SSH_ALLOW_FROM="${SSH_ALLOW_FROM:-}"

SSHD_DROPIN=/etc/ssh/sshd_config.d/00-agentic-pm.conf
SUDOERS_FILE="/etc/sudoers.d/90-${DEPLOY_USER}"
KEY_RE='^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com) [A-Za-z0-9+/=]+( .*)?$'

export DEBIAN_FRONTEND=noninteractive
APT_OPTS=(-y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold)

log()  { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33mWARN: %s\033[0m\n' "$*" >&2; }
die()  { printf '\033[1;31mLỖI: %s\033[0m\n' "$*" >&2; exit 1; }

add_authorized_key() {
  local owner="$1" home="$2" key="$3"
  install -d -m 700 -o "$owner" -g "$owner" "$home/.ssh"
  touch "$home/.ssh/authorized_keys"
  grep -qxF "$key" "$home/.ssh/authorized_keys" || printf '%s\n' "$key" >> "$home/.ssh/authorized_keys"
  chmod 600 "$home/.ssh/authorized_keys"
  chown "$owner:$owner" "$home/.ssh/authorized_keys"
}

# ---------------------------------------------------------------- preflight
[[ $EUID -eq 0 ]] || die "Cần chạy bằng root (sudo -i)."
# shellcheck source=/dev/null
. /etc/os-release
[[ "${ID:-}" == "ubuntu" ]] || die "Chỉ hỗ trợ Ubuntu (đang là ${ID:-unknown})."
[[ -n "$ADMIN_PUBKEY" ]]   || die "Thiếu ADMIN_PUBKEY."
[[ -n "$COOLIFY_PUBKEY" ]] || die "Thiếu COOLIFY_PUBKEY."
[[ "$ADMIN_PUBKEY" =~ $KEY_RE ]]   || die "ADMIN_PUBKEY không giống một public key OpenSSH."
[[ "$COOLIFY_PUBKEY" =~ $KEY_RE ]] || die "COOLIFY_PUBKEY không giống một public key OpenSSH."
[[ "$ADMIN_PUBKEY" != "$COOLIFY_PUBKEY" ]] || die "ADMIN_PUBKEY và COOLIFY_PUBKEY phải khác nhau."

log "Kiểm tra cấu hình máy (yêu cầu ≥ 4 vCPU / 16 GB RAM / 160 GB disk)"
cpus=$(nproc)
mem_gb=$(awk '/MemTotal/ {printf "%d", $2/1024/1024 + 0.5}' /proc/meminfo)
disk_gb=$(df -BG --output=size / | tail -1 | tr -dc '0-9')
echo "vCPU=$cpus RAM=${mem_gb}GB disk=${disk_gb}GB"
(( cpus >= 4 ))     || warn "vCPU < 4"
(( mem_gb >= 15 ))  || warn "RAM < 16 GB"
(( disk_gb >= 150 )) || warn "Disk < 160 GB"

# ---------------------------------------------------------------- packages
log "Cập nhật hệ thống và cài gói cơ bản"
apt-get update -q
apt-get "${APT_OPTS[@]}" upgrade
apt-get "${APT_OPTS[@]}" install ca-certificates curl gnupg ufw fail2ban unattended-upgrades jq

log "Bật unattended-upgrades (bản vá bảo mật tự động)"
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF

# ---------------------------------------------------------------- timezone
log "Đặt timezone $TIMEZONE"
timedatectl set-timezone "$TIMEZONE"
timedatectl set-ntp true || warn "Không bật được NTP"

# ---------------------------------------------------------------- users & keys
log "Tạo user $DEPLOY_USER (sudo, chỉ đăng nhập bằng key)"
if ! id "$DEPLOY_USER" &>/dev/null; then
  adduser --disabled-password --gecos "" "$DEPLOY_USER"
fi
usermod -aG sudo "$DEPLOY_USER"
printf '%s ALL=(ALL) NOPASSWD:ALL\n' "$DEPLOY_USER" > "$SUDOERS_FILE.tmp"
chmod 440 "$SUDOERS_FILE.tmp"
visudo -cf "$SUDOERS_FILE.tmp" >/dev/null || die "File sudoers không hợp lệ."
mv "$SUDOERS_FILE.tmp" "$SUDOERS_FILE"

deploy_home=$(getent passwd "$DEPLOY_USER" | cut -d: -f6)
add_authorized_key "$DEPLOY_USER" "$deploy_home" "$ADMIN_PUBKEY"

log "Cài public key của Coolify cho root (giữ nguyên các key đã có)"
add_authorized_key root /root "$COOLIFY_PUBKEY"

# ---------------------------------------------------------------- sshd
log "Siết SSH: tắt đăng nhập bằng mật khẩu, root chỉ dùng key"
install -d -m 755 /etc/ssh/sshd_config.d
sshd_backup=""
if ! grep -qiE '^[[:space:]]*Include[[:space:]]+/etc/ssh/sshd_config\.d/\*\.conf' /etc/ssh/sshd_config; then
  # Một số image của nhà cung cấp VPS bỏ dòng Include mặc định của Ubuntu.
  # Chèn vào DÒNG ĐẦU để giá trị trong sshd_config.d được ưu tiên (sshd lấy giá trị xuất hiện đầu tiên).
  sshd_backup="/etc/ssh/sshd_config.bak.$(date +%Y%m%d%H%M%S)"
  cp -a /etc/ssh/sshd_config "$sshd_backup"
  sed -i '1i Include /etc/ssh/sshd_config.d/*.conf' /etc/ssh/sshd_config
  warn "sshd_config thiếu dòng Include, đã thêm vào đầu file (backup: $sshd_backup)"
fi
# Tiền tố 00- để file này được đọc trước 50-cloud-init.conf (sshd lấy giá trị xuất hiện đầu tiên).
cat > "$SSHD_DROPIN" <<'EOF'
# Quản lý bởi infra/vps/bootstrap.sh (INF-01). Không sửa tay.
PubkeyAuthentication yes
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
PermitEmptyPasswords no
MaxAuthTries 3
LoginGraceTime 30
X11Forwarding no
EOF
chmod 644 "$SSHD_DROPIN"
if ! sshd -t; then
  rm -f "$SSHD_DROPIN"
  [[ -n "$sshd_backup" ]] && cp -a "$sshd_backup" /etc/ssh/sshd_config
  die "Cấu hình sshd lỗi, đã hoàn tác."
fi
# Kiểm tra lại giá trị hiệu lực, phòng trường hợp file khác vẫn ghi đè.
eff=$(sshd -T 2>/dev/null)
grep -qx 'passwordauthentication no' <<< "$eff" \
  || warn "sshd vẫn cho đăng nhập bằng mật khẩu, kiểm tra: grep -rn PasswordAuthentication /etc/ssh/"
systemctl reload ssh 2>/dev/null || systemctl restart ssh

# ---------------------------------------------------------------- firewall
log "Cấu hình UFW: chặn hết chiều vào, chỉ mở SSH"
ufw default deny incoming
ufw default allow outgoing
if [[ -z "$SSH_ALLOW_FROM" ]]; then
  ufw allow 22/tcp comment 'ssh'
else
  IFS=',' read -ra sources <<< "$SSH_ALLOW_FROM"
  for src in "${sources[@]}"; do
    src="${src// /}"
    if [[ -n "$src" ]]; then
      ufw allow from "$src" to any port 22 proto tcp comment 'ssh'
    fi
  done
  # Nếu trước đó đã mở 22 cho mọi IP thì đóng lại.
  ufw delete allow 22/tcp >/dev/null 2>&1 || true
fi
ufw --force enable

log "Bật fail2ban (jail sshd mặc định)"
systemctl enable --now fail2ban

# ---------------------------------------------------------------- docker
if ! command -v docker &>/dev/null; then
  log "Cài Docker CE từ apt repo chính thức"
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu %s stable\n' \
    "$(dpkg --print-architecture)" "${UBUNTU_CODENAME:-$VERSION_CODENAME}" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get "${APT_OPTS[@]}" install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
else
  log "Docker đã có: $(docker --version)"
fi

if [[ ! -f /etc/docker/daemon.json ]]; then
  log "Giới hạn log container (10 MB × 3 file)"
  install -d -m 755 /etc/docker
  cat > /etc/docker/daemon.json <<'EOF'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "3" }
}
EOF
  systemctl restart docker
else
  warn "/etc/docker/daemon.json đã tồn tại, giữ nguyên."
fi
systemctl enable --now docker

log "Chạy thử container"
docker run --rm hello-world >/dev/null && echo "hello-world OK"

# ---------------------------------------------------------------- done
log "INF-01 bootstrap xong"
cat <<EOF
  Timezone : $(timedatectl show -p Timezone --value)
  Docker   : $(docker --version)
  Compose  : $(docker compose version --short)
  UFW      : $(ufw status | head -1)
  SSH vào  : ${SSH_ALLOW_FROM:-mọi IP (chỉ bằng key)}

Bước tiếp theo:
  1. Giữ phiên này. Mở terminal khác thử: ssh ${DEPLOY_USER}@<IP> và sudo whoami
  2. Kiểm tra server localhost trong Coolify vẫn xanh
  3. Chạy: sudo bash /root/verify.sh
EOF
