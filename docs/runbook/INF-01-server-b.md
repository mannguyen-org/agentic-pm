# INF-01 · Chuẩn bị Server B (worker): checklist

> Việc làm tay. PM tự làm từng bước, đánh dấu `[x]` khi xong.
> Script đi kèm: `infra/server-b/bootstrap.sh` (cài đặt) và `infra/server-b/verify.sh` (kiểm tra).
> **DoD:** Server B hiện xanh trong Coolify và chạy được container test.

Server B là worker node: **chỉ chạy Agent Runner** (`docs/design/design.md` §3) và không public dịch vụ nào ra Internet. Tailscale và egress allowlist để sau, làm ở RUN-05.

---

## 0. Thuê VPS (~30 phút)

- [ ] Cấu hình tối thiểu: **≥ 4 vCPU · 16 GB RAM · 160 GB SSD (NVMe càng tốt)**
- [ ] Hệ điều hành: **Ubuntu 24.04 LTS** (22.04 cũng chạy được với script)
- [ ] Nên đặt cùng datacenter/region với Server A (VPS Hostinger) để độ trễ tới Redis, API và MinIO thấp. Ví dụ: gói KVM của Hostinger đủ cấu hình, cùng location với Server A.
- [ ] Lúc tạo VPS, thêm **public key SSH của bạn** cho root nếu nhà cung cấp cho phép (không thì dùng mật khẩu root cho lần đăng nhập đầu tiên).
- [ ] Ghi lại vào password manager, **không ghi vào repo**: IP public, mật khẩu root ban đầu.
- [ ] Mở thử **web console / VNC** của nhà cung cấp để biết đường vào khi lỡ tự khóa SSH.

## 1. Lấy public key mà Coolify dùng để SSH (~5 phút)

Trong Coolify (trên Server A):

- [ ] **Keys & Tokens → Private Keys → + Add**, đặt tên `server-b`, bấm *Generate new ED25519 key* rồi lưu. (Dùng lại key có sẵn cũng được, nhưng key riêng thì dễ thu hồi hơn.)
- [ ] Mở key vừa tạo, copy dòng **Public Key** (`ssh-ed25519 AAAA...`).

Chuẩn bị luôn public key của bạn trên laptop: `cat ~/.ssh/id_ed25519.pub`.

## 2. Chạy bootstrap trên Server B (~20 phút)

Script làm các việc sau, và chạy lại nhiều lần vẫn an toàn:
cập nhật gói · timezone `Asia/Ho_Chi_Minh` · tạo user `deploy` (sudo, chỉ đăng nhập bằng key) · cài key Coolify cho root ·
tắt SSH bằng mật khẩu (`PermitRootLogin prohibit-password`) · UFW chỉ mở 22 · fail2ban · unattended-upgrades ·
Docker CE + compose plugin cài từ apt repo chính thức (không dùng `curl | sh`) · xoay vòng log Docker · chạy thử `hello-world`.

Từ laptop, tại thư mục repo:

```bash
scp infra/server-b/bootstrap.sh infra/server-b/verify.sh root@<IP_SERVER_B>:/root/
```

```bash
ssh root@<IP_SERVER_B>
```

Trên Server B (thay 2 key bằng key thật; nên giới hạn IP SSH nếu IP nhà/văn phòng của bạn cố định):

```bash
ADMIN_PUBKEY='ssh-ed25519 AAAA... ban@laptop' \
COOLIFY_PUBKEY='ssh-ed25519 AAAA... coolify' \
SSH_ALLOW_FROM='<IP_SERVER_A>,<IP_CUA_BAN>' \
bash /root/bootstrap.sh
```

- [ ] Script chạy hết, in dòng `INF-01 bootstrap xong`.
- [ ] **Giữ nguyên phiên SSH hiện tại.** Mở terminal thứ hai trên laptop và thử:
  - [ ] `ssh deploy@<IP_SERVER_B>` vào được, chạy `sudo whoami` ra `root`
  - [ ] `ssh -o PubkeyAuthentication=no root@<IP_SERVER_B>` **bị từ chối** (đúng ý: mật khẩu đã tắt)
- [ ] Hai bước trên đều đúng thì mới đóng phiên đầu.

> `SSH_ALLOW_FROM` để trống nghĩa là mở cổng 22 cho mọi IP (vẫn chỉ đăng nhập được bằng key, có fail2ban chặn). Nếu giới hạn IP thì **bắt buộc phải có IP của Server A**, nếu không Coolify sẽ không SSH vào được.

## 3. Thêm Server B vào Coolify (~15 phút)

- [ ] **Servers → + Add**
  - Name: `server-b` · Description: `Worker node – agent runner`
  - IP: `<IP_SERVER_B>` · Port: `22` · User: `root`
  - Private Key: `server-b` (key tạo ở bước 1)
- [ ] Bấm **Validate & Install**. Docker đã cài sẵn nên Coolify chỉ kiểm tra rồi cấu hình thêm. Chờ tới khi báo *Server is reachable / validated*.
- [ ] **Proxy → chọn None/tắt proxy** cho `server-b`. Runner không public nên không cần Traefik, cũng không mở cổng 80/443.
- [ ] Trong cấu hình server, nếu có ô **Server Timezone** thì đặt `Asia/Ho_Chi_Minh`.
- [ ] Server `server-b` hiện trạng thái **xanh (reachable)** trong danh sách Servers.

## 4. Đặt timezone cho Server A (~5 phút)

Kế hoạch yêu cầu **cả hai server** dùng `Asia/Ho_Chi_Minh`, để Scheduled Tasks (báo cáo 18:00) chạy đúng giờ Việt Nam.

```bash
ssh root@<IP_SERVER_A> 'timedatectl set-timezone Asia/Ho_Chi_Minh && timedatectl | grep "Time zone"'
```

- [ ] Server A in ra `Time zone: Asia/Ho_Chi_Minh`
- [ ] Coolify **Settings → Instance's Timezone** = `Asia/Ho_Chi_Minh`
- [ ] Coolify → server `localhost` (Server A) → ô Server Timezone (nếu có) = `Asia/Ho_Chi_Minh`

## 5. Chạy container test qua Coolify (đây là DoD, ~10 phút)

- [ ] **Projects → + Add** tên `inf01-smoke` (project tạm)
- [ ] **+ New → Docker Image**, image `traefik/whoami:latest`, **Server/Destination: `server-b`**
- [ ] Không gán domain, không mở port → **Deploy**
- [ ] Log deploy kết thúc thành công, resource ở trạng thái **Running**
- [ ] (Không bắt buộc) Tab *Terminal* của resource → `wget -qO- localhost:80` có trả lời
- [ ] Chụp màn hình trạng thái Running để đính kèm khi báo xong
- [ ] **Xóa** resource và project `inf01-smoke`

## 6. Kiểm tra cuối (~5 phút)

```bash
ssh deploy@<IP_SERVER_B> 'sudo bash /root/verify.sh'
```

- [ ] Mọi dòng đều `PASS` (dòng `WARN` về cấu hình máy thì xem lại gói VPS)
- [ ] Gửi output cho Claude để cập nhật `PROGRESS.md` (INF-01 → `review`, kèm giờ thực tế)

---

## Ghi chú an toàn

- **Docker bỏ qua UFW với các port publish** (`-p 8080:80` sẽ mở ra Internet dù UFW chặn). Trên Server B **không publish port nào**. Runner chỉ gọi ra ngoài.
- User `deploy` có **sudo không cần mật khẩu**, đổi lại chỉ đăng nhập được bằng key. Nếu muốn sudo phải nhập mật khẩu, chạy `passwd deploy` rồi xóa file `/etc/sudoers.d/90-deploy`.
- Không thêm `deploy` vào group `docker` (quyền tương đương root). Dùng `sudo docker ...`.
- Coolify SSH bằng `root` + key (`prohibit-password`). Chế độ non-root của Coolify còn thử nghiệm nên chưa dùng.
- Không lưu IP, key, mật khẩu vào repo. Secrets thật nằm trong Coolify / password manager.

## Khi gặp sự cố

| Triệu chứng | Cách xử lý |
|---|---|
| Tự khóa SSH | Vào web console/VNC của nhà cung cấp → `rm /etc/ssh/sshd_config.d/00-agentic-pm.conf && systemctl restart ssh`, hoặc `ufw disable` |
| Coolify báo *Server is not reachable* | Kiểm tra IP Server A có trong `SSH_ALLOW_FROM` không (`ufw status`), key Coolify có trong `/root/.ssh/authorized_keys` không, rồi chạy `ssh -v` từ Server A |
| Script báo `sshd_config thiếu dòng Include` | Bình thường với một số image của nhà cung cấp. Script tự chèn `Include` vào đầu file và giữ backup `/etc/ssh/sshd_config.bak.*` |
| `apt` báo bị lock | Unattended-upgrades đang chạy lần đầu, đợi vài phút rồi chạy lại script |
| Validate báo lỗi Docker | `systemctl status docker`, `journalctl -u docker -n 50` |
