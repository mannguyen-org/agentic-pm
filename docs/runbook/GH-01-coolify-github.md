# GH-01 · Kết nối Coolify ↔ GitHub App, deploy hello, Preview theo PR

Script: `infra/coolify/gh-01-apps.sh` (plan/apply) · Hostname một cấp theo [ADR-003](../decisions/ADR-003-hostname-mot-cap.md)

> Repo là public: không ghi domain, IP, key vào file này. `<domain>` = domain gốc.

| Bước | Ai | Trạng thái |
|---|---|---|
| 1. Tạo GitHub App của Coolify, cài vào repo `agentic-pm` | PM | ✅ |
| 2. Tạo app `pm-api`, `pm-console` (script apply) | Claude | ✅ |
| 3. Merge PR GH-01 → auto-deploy lần đầu | PM | ✅ |
| 4. Kiểm tra domain + SSL | Claude | ✅ |
| 5. PR thử → preview URL | Claude + PM | ⏳ |

## 1. GitHub App của Coolify
App này **khác** `agentic-pm-bot` (GH-02): Coolify dùng nó để clone repo, nhận webhook push/PR và comment link preview.

1. Coolify → menu trái **Sources** → **+ Add**
2. Điền:
   | Ô | Giá trị |
   |---|---|
   | Name | `coolify-mannguyen-org` |
   | Organization (on GitHub) | `mannguyen-org` |
   | System Wide | bỏ tick |
3. **Continue**. Ở màn hình tiếp:
   - **Webhook Endpoint**: chọn URL `https://coolify.<domain>` (không chọn địa chỉ IP / http)
   - Bật **Preview Deployments** (nếu có tuỳ chọn) → **Register Now**
4. Trình duyệt chuyển sang GitHub, tên App đã điền sẵn → **Create GitHub App for mannguyen-org**
5. Quay về Coolify → bấm **Install Repositories on GitHub** → chọn `mannguyen-org` → **Only select repositories** → chọn `agentic-pm` → **Install**
6. Kiểm tra: Coolify → Sources → app mới có **App ID**, **Installation ID** (không trống)

Báo Claude "xong bước 1".

## 2. Tạo app (Claude chạy)
```bash
COOLIFY_URL=https://coolify.<domain> ROOT_DOMAIN=<domain> infra/coolify/gh-01-apps.sh plan
COOLIFY_URL=https://coolify.<domain> ROOT_DOMAIN=<domain> infra/coolify/gh-01-apps.sh apply
```
| App | Dockerfile | Port | Domain | Health | Preview |
|---|---|---|---|---|---|
| `pm-api` | `apps/api/Dockerfile` | 3001 | `https://api-pm.<domain>` | `/health` | `api-pm-pr-{{pr_id}}.<domain>` |
| `pm-console` | `apps/console/Dockerfile` | 3000 | `https://pm.<domain>` | `/api/health` | `pm-pr-{{pr_id}}.<domain>` |

Cả hai: auto-deploy khi push `main`, watch paths (chỉ build lại app có code đổi), 512 MB / 1 CPU, **chặn preview cho PR từ fork** (repo public).

PM kiểm tra trong UI: app → **Advanced** → *Preview Deployments* bật, *Allow Public PR Deployments* **tắt**.

## 3. Merge PR GH-01
Merge = push `main` → Coolify nhận webhook → build + deploy 2 app (2–4 phút mỗi app). Theo dõi: Coolify → app → **Deployments**.

## 4. Kiểm tra
```bash
curl -s https://api-pm.<domain>/health        # {"status":"ok","taskStates":9}
curl -s https://pm.<domain>/api/health        # {"status":"ok","app":"console"}
```

### Lưu ý deploy lần đầu
| Triệu chứng | Nguyên nhân | Cách xử lý |
|---|---|---|
| Merge xong nhưng app không deploy (`skipped`) | Watch paths: commit không đổi file của app đó | Lần đầu bấm **Deploy** tay trong Coolify |
| `New container is unhealthy`, log `wget: can't connect … Connection refused` dù app đã *Ready* | wget của Alpine đổi `localhost` thành `::1` (IPv6), Next.js chỉ nghe IPv4 | Health check host = `127.0.0.1` (script đã đặt) |

### Nếu Cloudflare trả 526 (origin không có chứng chỉ hợp lệ)
Let's Encrypt HTTP-01 có thể hỏng sau proxy (nhất là khi bật *Always Use HTTPS*). Dùng **Cloudflare Origin Certificate**:
1. Cloudflare → domain → **SSL/TLS → Origin Server → Create Certificate** → RSA 2048, hostnames `<domain>`, `*.<domain>`, 15 năm → copy **Origin Certificate** và **Private Key**
2. SSH VPS, lưu 2 file vào thư mục cert của Traefik do Coolify quản lý:
```bash
sudo install -m 600 /dev/stdin /data/coolify/proxy/certs/cf-origin.key   # dán Private Key, Ctrl-D
sudo install -m 644 /dev/stdin /data/coolify/proxy/certs/cf-origin.crt   # dán Origin Certificate, Ctrl-D
```
3. Coolify → **Servers → localhost → Proxy → Dynamic Configurations** → thêm file `cf-origin.yaml`:
```yaml
tls:
  certificates:
    - certFile: /traefik/certs/cf-origin.crt
      keyFile: /traefik/certs/cf-origin.key
```
4. Restart proxy, curl lại mục 4.

## 5. Preview theo PR
1. Claude mở PR thử sửa trang chủ Console (branch `test/GH-01-preview`)
2. Coolify build preview, comment link vào PR
3. Kiểm tra `curl -s https://pm-pr-<số PR>.<domain>/api/health` → 200, SSL hợp lệ
4. Đóng PR thử → Coolify tự xoá preview

## Rollback
Coolify → project `agentic-pm` → xoá `pm-api`, `pm-console`. GitHub App của Coolify: GitHub org **Settings → GitHub Apps → Uninstall**.
