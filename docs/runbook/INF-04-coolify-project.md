# INF-04 · Coolify project `agentic-pm`

Script: `infra/coolify/inf-04-provision.sh` (plan/apply) · Kiểm tra: `infra/coolify/inf-04-verify.sh`

> Thay `<domain>` bằng domain gốc thật (lưu ngoài repo). Repo là public: không ghi domain, IP, key vào file này.

| Bước | Ai | Trạng thái |
|---|---|---|
| 1. Dry-run script | Claude | ✅ 12/12/2026 |
| 2. Cloudflare R2: bucket + API token, S3 storage trên Coolify | PM | ✅ 12/12/2026 |
| 3. Chạy script `apply` | Claude (sau khi PM duyệt) | ✅ 12/12/2026: project, Postgres, Redis, Garage, 8 shared vars |
| 4. Garage: kiểm tra bucket `artifacts` (SSH + docker exec) | PM | ✅ 12/12/2026: 1 node HEALTHY, bucket artifacts, key mặc định RWO = S3_ACCESS_KEY |
| 5. Shared Variable `ANTHROPIC_API_KEY` | PM | ✅ 12/12/2026 (cấp environment) |
| 6. DNS + kiểm tra kết nối từ container test | PM | ✅ 12/12/2026: pg_isready OK, PONG, Garage 403. ⚠️ DNS đang bật proxy Cloudflare (xem ghi chú mục 6) |
| 7. Verify + backup đầu tiên | Claude | ✅ 12/12/2026: verify 15 PASS, backup đầu success, file có trên R2 (PM xác nhận) |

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
Tạo: project + env `production`, Postgres 16 (1 GB/1 CPU), Redis 7 AOF (256 MB/0.5 CPU), Garage (S3, [ADR-002](../decisions/ADR-002-garage-thay-minio.md)), shared vars `DATABASE_URL`, `REDIS_URL`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_FORCE_PATH_STYLE`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` (key mặc định Garage sinh, script không in giá trị), lịch backup `30 2 * * *` → `r2-offsite` (chạy ngay lần đầu). Chạy lại nhiều lần an toàn.

## 4. Garage (thay MinIO, ADR-002)
Image `dxflrs/garage` không có shell nên Terminal của Coolify không dùng được. Chạy CLI `garage` qua SSH:
```bash
ssh deploy@<VPS_IP>
G=$(sudo docker ps --filter 'name=^garage-' --format '{{.Names}}' | head -1); echo "$G"
sudo docker exec "$G" /garage status                  # 1 node, HEALTHY
sudo docker exec "$G" /garage bucket list             # có artifacts
sudo docker exec "$G" /garage key list                # có 1 key
sudo docker exec "$G" /garage bucket info artifacts   # key đó có quyền RWO
```
- [ ] Tăng thời gian đọc body của Traefik (mặc định Traefik v3 cắt request sau 60s, file lớn tải chậm sẽ lỗi
  "Mất kết nối khi tải file"; log Garage báo `error reading a body from connection`). Coolify →
  Servers → Proxy → Configuration, thêm vào `command` rồi **Restart Proxy**:
  ```
  - '--entrypoints.http.transport.respondingTimeouts.readTimeout=600s'
  - '--entrypoints.https.transport.respondingTimeouts.readTimeout=600s'
  ```
  Kiểm tra: tải một file vài chục MB trong wizard (UI-03) qua mạng chậm, không lỗi sau 60s.
- [ ] Không gán domain public cho Garage ở giai đoạn này: app và runner gọi nội bộ qua `S3_ENDPOINT`. Domain `s3-pm.<domain>` chỉ cần khi Console tải file trực tiếp (presigned URL), đã làm ở API-03 (`infra/coolify/api-03-storage.sh`, xem `docs/runbook/API-03-projects.md`)

## 5. Shared Variables (PM nhập, Claude không đọc giá trị)
Coolify → Project `agentic-pm` → **Shared Variables**:
- [x] `ANTHROPIC_API_KEY`: đặt ở cấp **environment `production`** (12/12/2026), tham chiếu `{{environment.ANTHROPIC_API_KEY}}`
- Ứng dụng tham chiếu bằng `{{project.DATABASE_URL}}` …

## 6. DNS + kết nối từ container test
- [ ] Cloudflare DNS, bản ghi A trỏ về IP VPS, **Proxied** (đám mây cam): `pm`, `api-pm`, `s3-pm` (một cấp, [ADR-003](../decisions/ADR-003-hostname-mot-cap.md)). SSL/TLS mode: **Full (strict)**
- [ ] Kiểm tra: `dig +short pm.<domain>` ra IP VPS

> Đã đổi từ `api.pm`/`s3.pm` (hai cấp, Universal SSL không phủ) sang `api-pm`/`s3-pm` theo ADR-003. Giới hạn 100 MB/request qua proxy: upload lớn đi mạng nội bộ hoặc multipart.
- [ ] SSH vào VPS, chạy container test trong mạng `coolify` (UUID lấy trên Coolify hoặc `docker ps`):
```bash
PG=<pg-uuid>; RD=<redis-uuid>; G=$(sudo docker ps --filter 'name=^garage-' --format '{{.Names}}' | head -1)
sudo docker run --rm --network coolify postgres:16-alpine pg_isready -h "$PG" -p 5432
RP=$(sudo docker exec "$RD" printenv REDIS_PASSWORD)
sudo docker run --rm --network coolify -e REDISCLI_AUTH="$RP" redis:7-alpine redis-cli -h "$RD" ping; unset RP
sudo docker run --rm --network coolify curlimages/curl -s -o /dev/null -w '%{http_code}\n' "http://$G:3900/"
```
Kỳ vọng: `accepting connections`, `PONG`, `403` (Garage trả lời, request chưa ký). Garage phải bật **Connect to Predefined Network** (script đã bật).

## 7. Verify
```bash
COOLIFY_URL=https://<coolify-domain> COOLIFY_TOKEN=<token> infra/coolify/inf-04-verify.sh
```
Không có dòng `FAIL`, backup gần nhất `success`. Kiểm tra thêm trên Cloudflare: bucket `agentic-pm-backups` có file dump mới.

## Rollback
Coolify → Project `agentic-pm` → xoá từng resource (chọn xoá cả volume) → xoá project. Không ảnh hưởng project khác.
