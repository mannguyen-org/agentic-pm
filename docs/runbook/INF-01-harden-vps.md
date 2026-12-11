# INF-01 · Harden VPS (1 máy): checklist

> Việc làm tay. PM tự làm từng bước, đánh dấu `[x]` khi xong.
> Quyết định nền: [ADR-001 · Chạy toàn bộ hệ thống trên 1 VPS](../decisions/ADR-001-single-vps.md).
> Script: `infra/vps/bootstrap.sh` (harden) và `infra/vps/verify.sh` (kiểm tra).
> **DoD:** `verify.sh` không có FAIL; Coolify chỉ còn server `localhost` (xanh) và chạy được container test.
> **Trạng thái 02/12/2026:** DoD đạt. `whoami` chạy trên `localhost`, gọi qua Traefik trả HTTP 200.

Toàn bộ hệ thống (Coolify, Console, API, DB, Redis, MinIO, Agent Runner, app của khách) chạy trên VPS Hostinger hiện có (`srv2208899`). Không có Server B.

---

> Thay `<VPS_IP>` và `<COOLIFY_DOMAIN>` bằng giá trị thật (lưu ngoài repo, ví dụ password manager). Repo là public.

## 1. Bootstrap VPS ✅ đã làm 02/12/2026

`bootstrap.sh` đã chạy trên VPS: user `deploy` (chỉ đăng nhập bằng key, sudo), SSH tắt mật khẩu (`PermitRootLogin prohibit-password`), UFW chỉ mở 22, fail2ban, unattended-upgrades, timezone OS `Asia/Ho_Chi_Minh`. Docker đã có sẵn từ Coolify nên script không cài lại.

Khi cần chạy lại (script chạy lại nhiều lần vẫn an toàn), `COOLIFY_PUBKEY` phải là public key của **"localhost's key"** trong Coolify (Keys & Tokens).

## 2. Dọn entry `server-b` trùng lặp (~10 phút)

Lúc làm INF-01, chính VPS này đã được thêm vào Coolify lần thứ hai dưới tên `server-b` (cùng SSH host key với `localhost`). Phải bỏ entry này để không deploy nhầm lên đó.

- [x] Coolify → **Servers → `server-b`**: xác nhận chưa có resource nào chạy trên server này
- [x] Mở trang Coolify ở một tab khác để lát nữa kiểm tra lại
- [x] `server-b` → **Delete** (chỉ xoá entry trong Coolify, không đụng tới máy)
- [x] Ngay sau đó mở `https://<COOLIFY_DOMAIN>` và một app đang chạy: vẫn vào được. Nếu proxy bị dừng: **Servers → `localhost` → Proxy → Start**
- [x] Thu hồi key `server-b` trên VPS. Lệnh này chỉ xoá dòng chứa key `server-b`, giữ nguyên "localhost's key" và key của bạn:
  ```bash
  cp /root/.ssh/authorized_keys /root/.ssh/authorized_keys.bak
  sed -i '/ICk7KWmaYSwVhnnncQ4oGoTIHsPSh6cERessYUjHhkIs/d' /root/.ssh/authorized_keys
  ```
- [x] Coolify → **Keys & Tokens → Private Keys → `server-b` → Delete**
- [x] Coolify → Servers → `localhost` vẫn **xanh (reachable)**

## 3. Kiểm tra UFW không chặn dịch vụ trên host (~5 phút)

UFW chỉ mở 22. Các container có publish port (Traefik 80/443, Coolify) **không bị ảnh hưởng** vì Docker bỏ qua UFW. Chỉ các dịch vụ chạy trực tiếp trên host (không qua Docker) mới có thể bị chặn.

```bash
ss -tlnp | grep -v -E 'docker-proxy|127\.0\.0\.1|\[::1\]'
```

- [x] Ngoài `sshd` (:22), các dòng còn lại là dịch vụ trên host. Gửi output cho Claude xem có cần mở cổng không. *(02/12: chỉ có sshd và systemd-resolved ở localhost, không cần mở thêm)*
- [x] Kiểm tra lại các app đang public vẫn truy cập được.

## 3b. Chặn port Docker publish ra Internet (~10 phút)

Coolify mặc định publish `8000` (UI qua HTTP thường), `6001` (realtime), `6002` (terminal) ra mọi IP. Khi đã vào Coolify bằng domain (`https://<COOLIFY_DOMAIN>`, qua Traefik) thì không cần mở các cổng này. **UFW không chặn được** chúng. Có hai lớp chặn: firewall của Hostinger, và chain `DOCKER-USER` ngay trên VPS (lớp này không phụ thuộc nhà cung cấp).

> **Khi kiểm tra từ laptop, phải tắt WireGuard "mn-pc" trước.** VPN này chạy trên chính VPS (`wg-easy`), nên traffic đi qua tunnel không đi vào từ `eth0` và không bị cả hai lớp chặn. Ngày 02/12 đã có lần kết luận sai "firewall không chặn được" vì thử khi VPN đang bật. Từ trong VPN vẫn vào được 8000, 6001, 6002: đây là chủ ý, vì VPN là mạng tin cậy.

Lớp 1 · firewall Hostinger (giữ làm lớp phụ). Rule hiện tại:

| Action | Protocol | Port | Source |
|---|---|---|---|
| Accept | TCP | 22 | Any |
| Accept | TCP | 80 | Any |
| Accept | TCP | 443 | Any |
| Accept | UDP | 443 | Any |
| Accept | UDP | 51820 | Any (WireGuard `wg-easy`) |
| Drop | Any | Any | Any |

Lớp 2 · `DOCKER-USER` trên VPS (lớp chặn thật sự):

```bash
scp infra/vps/docker-user-firewall.sh infra/vps/verify.sh root@<VPS_IP>:/root/
```

```bash
ssh root@<VPS_IP> 'bash /root/docker-user-firewall.sh install'
```

- [x] Từ laptop (**đã tắt VPN**), lệnh dưới in ra `HTTP 000` (đã chặn), không phải `HTTP 302`: *(02/12: 8000, 6001, 6002, 8080 đều bị chặn; 22, 80, 443 mở)*
  ```bash
  curl -s -o /dev/null -w "HTTP %{http_code}\n" --max-time 6 http://<VPS_IP>:8000
  ```
- [x] `https://<COOLIFY_DOMAIN>` vẫn đăng nhập được *(02/12: HTTP 302 về trang đăng nhập)*
- [x] Mở **Terminal** của một resource trong Coolify: gõ được lệnh (realtime và terminal chạy qua Traefik)
- [ ] Nếu Terminal hỏng: `ssh root@<VPS_IP> 'BLOCK_TCP_PORTS=8000 bash /root/docker-user-firewall.sh install'` (chỉ chặn 8000), rồi báo Claude
- Gỡ toàn bộ: `bash /root/docker-user-firewall.sh remove`

## 4. Timezone trong Coolify (~3 phút)

- [x] **Servers → `localhost` → Server timezone** = `Asia/Ho_Chi_Minh` → Save (hiện đang là `UTC`)
- [x] **Settings → Instance's Timezone** = `Asia/Ho_Chi_Minh`

## 5. Kiểm tra cuối bằng script (~3 phút)

```bash
ssh deploy@<VPS_IP> 'sudo bash /root/verify.sh'
```

- [x] Không có dòng `FAIL`
- [x] Hai dòng `WARN` sau là **bình thường** trên máy này:
  - cấu hình máy dưới mức (2 vCPU / 8 GB), xem bước 7
  - container publish port: Traefik 80/443 và Coolify

## 6. Container test qua Coolify (DoD, ~10 phút)

- [x] **Projects → + Add** tên `inf01-smoke` (project tạm)
- [x] **+ New → Docker Image** `traefik/whoami:latest`, server **`localhost`**
- [x] Không gán domain, không mở port → **Deploy**
- [x] Deploy thành công, trạng thái **Running**, chụp màn hình
- [ ] **Xoá** resource và project `inf01-smoke`

## 7. Dung lượng VPS (quyết định của PM)

VPS hiện có **2 vCPU / 8 GB RAM**. ADR-001 đề xuất nâng lên **≥ 4 vCPU / 16 GB** (nâng gói tại chỗ, vẫn 1 máy) **trước RUN-05** (02/01/2027), vì runner sẽ chạy chung với Coolify, DB, MinIO và app của khách.

- [ ] PM quyết định thời điểm nâng gói (không chặn INF-01)
- [ ] Khi tiện: reboot VPS để nạp kernel mới (Coolify báo `reboot_required`). Reboot làm gián đoạn mọi app vài phút, nên chọn giờ ít người dùng.

---

## Ghi chú an toàn

- **Docker bỏ qua UFW với các port publish.** Không publish port cho runner hay DB. Chỉ Traefik được mở 80/443.
- User `deploy` có sudo không cần mật khẩu, chỉ đăng nhập được bằng key. Nếu muốn sudo phải nhập mật khẩu: `passwd deploy` rồi xoá `/etc/sudoers.d/90-deploy`.
- Không thêm `deploy` vào group `docker` (quyền tương đương root).
- Không lưu IP, key, mật khẩu vào repo.

## Khi gặp sự cố

| Triệu chứng | Cách xử lý |
|---|---|
| Tự khóa SSH | Vào web console/VNC của Hostinger → `rm /etc/ssh/sshd_config.d/00-agentic-pm.conf && systemctl restart ssh`, hoặc `ufw disable` |
| Coolify báo `localhost` *not reachable* | Kiểm tra "localhost's key" còn trong `/root/.ssh/authorized_keys`; khôi phục từ `authorized_keys.bak` nếu cần |
| Script báo `sshd_config thiếu dòng Include` | Bình thường với image của Hostinger. Script tự chèn `Include` vào đầu file, giữ backup `/etc/ssh/sshd_config.bak.*` |
| Một app không truy cập được sau khi bật UFW | App đó không chạy qua Docker publish. Mở cổng cần thiết: `ufw allow <port>/tcp`, rồi ghi lại trong runbook này |
| `apt` báo bị lock | Unattended-upgrades đang chạy, đợi vài phút |
