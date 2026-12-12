# INF-04 · Coolify project `agentic-pm`

Script: `infra/coolify/inf-04-provision.sh` (plan/apply) · Kiểm tra: `infra/coolify/inf-04-verify.sh`

> Thay `<domain>` bằng domain gốc thật (lưu ngoài repo). Repo là public: không ghi domain, IP, key vào file này.

| Bước | Ai | Trạng thái |
|---|---|---|
| 1. Dry-run script | Claude | ✅ 12/12/2026 |
| 2. Cloudflare R2: bucket + API token, S3 storage trên Coolify | PM | ⏳ |
| 3. Chạy script `apply` | Claude (sau khi PM duyệt) | ⏳ |
| 4. MinIO: domain, bucket `artifacts`, access key riêng | PM | ⏳ |
| 5. Shared Variables còn lại | PM | ⏳ |
| 6. DNS + kiểm tra kết nối từ container test | PM | ⏳ |
| 7. Verify + backup đầu tiên | Claude | ⏳ |

## 1. Dry-run
```bash
COOLIFY_URL=https://<coolify-domain> COOLIFY_TOKEN=<token> infra/coolify/inf-04-provision.sh plan
```
Chỉ gọi GET, in ra những gì sẽ tạo.

## 2. Cloudflare R2 (off-site backup)
- [ ] Cloudflare → **R2** → **Create bucket**: `agentic-pm-backups` (location: Asia-Pacific)
- [ ] Bucket → **Settings → Object lifecycle rules**: xoá object sau 30 ngày (lớp chặn thứ hai, ngoài retention 14 ngày của Coolify)
- [ ] **R2 → Manage API tokens → Create API token**: quyền **Object Read & Write**, chỉ áp dụng cho bucket `agentic-pm-backups`. Lưu Access Key ID + Secret vào password manager
- [ ] Coolify → **Storages → + Add**:
  - Name: `r2-offsite` (đúng tên, script tìm theo tên)
  - Endpoint: `https://<account-id>.r2.cloudflarestorage.com`
  - Region: `auto` · Bucket: `agentic-pm-backups`
  - Access Key / Secret: từ bước trên → **Validate** phải xanh

## 3. Apply
```bash
COOLIFY_URL=https://<coolify-domain> COOLIFY_TOKEN=<token> infra/coolify/inf-04-provision.sh apply
```
Tạo: project + env `production`, Postgres 16 (1 GB/1 CPU), Redis 7 AOF (256 MB/0.5 CPU), MinIO, shared vars `DATABASE_URL`, `REDIS_URL`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, lịch backup `30 2 * * *` → `r2-offsite` (chạy ngay lần đầu). Chạy lại nhiều lần an toàn.

## 4. MinIO
- [ ] Coolify → `agentic-pm` → `agentic-pm-minio` → **Settings**: domain MinIO API `https://s3.pm.<domain>:9000`, Console `https://console.s3.pm.<domain>:9001` → **Restart**
- [ ] Đăng nhập Console (user/mật khẩu root ở tab **Environment Variables**: `SERVICE_USER_MINIO` / `SERVICE_PASSWORD_MINIO`)
- [ ] **Buckets → Create**: `artifacts` (private)
- [ ] **Access Keys → Create**: key riêng cho app (không dùng root), policy chỉ bucket `artifacts`

## 5. Shared Variables (PM nhập, Claude không đọc giá trị)
Coolify → Project `agentic-pm` → **Shared Variables**:
- [ ] `S3_ACCESS_KEY`, `S3_SECRET_KEY`: key ở bước 4
- [ ] `ANTHROPIC_API_KEY`
- Ứng dụng tham chiếu bằng `{{project.DATABASE_URL}}` …

## 6. DNS + kết nối từ container test
- [ ] Tại nhà cung cấp DNS, bản ghi A trỏ về IP VPS: `pm`, `api.pm`, `s3.pm`, `console.s3.pm`
- [ ] Kiểm tra: `dig +short pm.<domain>` ra IP VPS
- [ ] SSH vào VPS, chạy container test trong mạng `coolify` (thay `<uuid>` bằng UUID resource trên Coolify):
```bash
docker run --rm --network coolify postgres:16-alpine pg_isready -h <pg-uuid> -p 5432
docker run --rm --network coolify redis:7-alpine redis-cli -h <redis-uuid> -a '<redis-password>' ping
docker run --rm --network coolify curlimages/curl -sf http://minio-<minio-uuid>:9000/minio/health/live && echo MINIO_OK
```
Kỳ vọng: `accepting connections`, `PONG`, `MINIO_OK`.

## 7. Verify
```bash
COOLIFY_URL=https://<coolify-domain> COOLIFY_TOKEN=<token> infra/coolify/inf-04-verify.sh
```
Không có dòng `FAIL`, backup gần nhất `success`. Kiểm tra thêm trên Cloudflare: bucket `agentic-pm-backups` có file dump mới.

## Rollback
Coolify → Project `agentic-pm` → xoá từng resource (chọn xoá cả volume) → xoá project. Không ảnh hưởng project khác.
