# API-03 · Projects, Questions, Requirements

Code `apps/api/src/{projects,questions,requirements,storage}`. Lựa chọn PM duyệt 14/12: **1a** presigned URL qua domain `s3-pm`, **2a** bảng `requirement_file`, **3a** không xoá dự án, **4a** PDF/DOCX/MD/TXT/PNG/JPG/WEBP ≤ 50 MB.

## Endpoint
| Endpoint | Quyền | Ghi chú |
|---|---|---|
| `POST /projects` | PM | Một transaction: project + 8 phase P0–P7 (P0 `active`) + 7 gate G1–G7 (checklist từ `GATE_CHECKLISTS`). `code`: chữ IN HOA/số/`-`, 2–32 ký tự, trùng → 409. Khách: `customerId` có sẵn hoặc `customer {name, contactEmail}` tạo mới |
| `GET /projects?status=` · `GET /projects/:id` | PM, scheduler, runner, reporter | Chi tiết có phase, gate, `openBlockingQuestions` |
| `PATCH /projects/:id` | PM | Tên, `status` (active/paused/done), ngân sách, stack. **Không có DELETE** |
| `GET /projects/:id/questions?status=&blocking=` | mọi role | |
| `POST /projects/:id/questions` | PM, runner | Analyst agent tạo câu hỏi qua runner |
| `PATCH …/questions/:qid` | PM | Chỉ khi chưa `answered` (409) |
| `POST …/questions/:qid/send` | PM | `open → sent` (đã gửi khách) |
| `POST …/questions/:qid/answer` | PM | `→ answered`; trả lời lại = cập nhật |
| `POST /projects/:id/requirements` | PM | Kiểm loại/dung lượng, tạo bản ghi `pending`, trả presigned PUT (15 phút) |
| `POST …/requirements/:fid/complete` | PM | API đọc file trên kho: thiếu → 409; size/type khác khai báo → xoá, 422; đúng → lưu sha256, `uploaded` |
| `GET …/requirements` · `GET …/:fid/download` | PM, runner | Presigned GET 5 phút, tải về đúng tên gốc |

Mọi thao tác ghi đều vào `audit_log` (`project.*`, `customer.create`, `question.*`, `requirement.*`).

## Luồng upload (Console, UI-03)
```
Console → POST /projects/:id/requirements {filename, contentType, size}
        ← {file, upload: {url, method: PUT, headers: {Content-Type}}}
Console → PUT upload.url (header Content-Type đúng như trên; sai → Garage trả 403)
Console → POST /projects/:id/requirements/:fid/complete
```
File đi thẳng trình duyệt → Cloudflare → Garage, không qua API (giới hạn 100 MB/request của Cloudflare, file ≤ 50 MB).

## Kho file (Garage, ADR-002)
| Biến pm-api | Production | Preview |
|---|---|---|
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_FORCE_PATH_STYLE`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | Chép từ shared vars của project (INF-04) | **Rỗng** |
| `S3_PUBLIC_ENDPOINT` | `https://s3-pm.<domain>` (ký presigned URL) | **Rỗng** |

Thiếu cả 4 biến chính → upload trả 503 (preview). Thiếu một phần → app không khởi động (báo tên biến).

- API ký URL bằng `S3_PUBLIC_ENDPOINT`, đọc/xoá object qua `S3_ENDPOINT` nội bộ.
- **CORS của bucket** do API đặt lúc khởi động theo `CORS_ORIGINS` (chỉ Console được PUT/GET từ trình duyệt). Lỗi chỉ ghi log `Storage`.
- Object key: `projects/<project>/requirements/<file>/<tên-ascii>`.

```bash
COOLIFY_URL=https://<coolify-domain> ROOT_DOMAIN=<domain> COOLIFY_TOKEN=... infra/coolify/api-03-storage.sh plan
COOLIFY_URL=https://<coolify-domain> ROOT_DOMAIN=<domain> COOLIFY_TOKEN=... infra/coolify/api-03-storage.sh apply
```
Domain Garage: template Coolify sinh route Traefik từ **Service configuration → Garage · S3 API URL** (biến `GARAGE_S3_API_URL`), không từ trường domain. Đặt `https://s3-pm.<domain>`, Save, **Redeploy** (Restart không sinh lại route; lần đầu chờ cert, Cloudflare trả 526 trong lúc đó). Script đặt biến này và kiểm `s3-pm` trả 403 (request chưa ký). Đổi key Garage → sửa shared var của project rồi chạy lại script.

> ⚠️ Web URL và Admin URL của Garage là trường bắt buộc nên vẫn mở qua host `sslip.io` (từ INF-04, đi thẳng IP VPS). Admin API có token bảo vệ. Đóng hẳn bằng firewall chỉ nhận 443 từ dải IP Cloudflare (HRD).

## Kiểm với Garage thật (dev)
```bash
S3_TEST_ENDPOINT=http://127.0.0.1:3900 S3_TEST_ACCESS_KEY=... S3_TEST_SECRET_KEY=... \
  pnpm --filter @agentic-pm/api exec vitest run src/storage
```
Không có các biến này thì test đó tự bỏ qua (CI dùng kho giả).
