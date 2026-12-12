# ADR-003 · Mọi hostname public chỉ một cấp dưới domain gốc

- **Ngày:** 12/12/2026
- **Trạng thái:** Đã chấp nhận
- **Người quyết định:** PM (Mẫn)
- **Thay cho:** `api.pm.<domain>`, `s3.pm.<domain>` trong `docs/design/design.md` mục 3 và `docs/plan/tasks.md` (INF-04, API-01)

## Bối cảnh

Lúc làm INF-04, DNS của domain gốc nằm trên Cloudflare và các bản ghi đang bật proxy (đám mây cam). Chứng chỉ Universal SSL miễn phí của Cloudflare chỉ phủ domain gốc và **một cấp** subdomain (`*.<domain>`). Các tên hai cấp như `api.pm.<domain>` sẽ lỗi SSL handshake khi đi qua proxy, trừ khi mua Advanced Certificate Manager (10 USD/tháng).

Các phương án đã cân nhắc: tắt proxy cho tên hai cấp (mất WAF/ẩn IP của Cloudflare cho API), mua ACM, hoặc đổi tên thành một cấp.

## Quyết định

Mọi hostname public của hệ thống chỉ **một cấp** dưới domain gốc và **giữ proxy Cloudflare**:

| Thành phần | Trước | Sau |
|---|---|---|
| Console | `pm.<domain>` | `pm.<domain>` (không đổi) |
| Orchestrator API | `api.pm.<domain>` | `api-pm.<domain>` |
| Artifact store (Garage, ADR-002) | `s3.pm.<domain>` | `s3-pm.<domain>` |

Quy tắc áp dụng cho cả tên sinh tự động sau này: preview deployment theo PR (GH-01, GH-05) và app của dự án khách (CF-02) dùng dạng `<tên>-<phần-phân-biệt>.<domain>`, ví dụ `pm-pr-12.<domain>`, không dùng `12.pm.<domain>` (mẫu mặc định của Coolify).

Cloudflare SSL/TLS mode: **Full (strict)**. Traefik trên VPS vẫn xin chứng chỉ Let's Encrypt (HTTP-01 đi qua proxy được).

## Hệ quả

**Được:** giữ proxy Cloudflare (ẩn IP VPS, WAF, chống DDoS) mà không tốn tiền chứng chỉ; quy tắc đơn giản, dễ kiểm tra.

**Mất / rủi ro:**

| Rủi ro | Mức | Biện pháp |
|---|---|---|
| Gói free Cloudflare giới hạn **100 MB mỗi request** qua proxy: upload artifact lớn lên `s3-pm` sẽ lỗi 413 | Trung bình | Upload từ runner/API đi mạng nội bộ (`S3_ENDPOINT`), không qua proxy. Upload từ trình duyệt dùng multipart, mỗi part < 100 MB (UI-04/UI-07) |
| Request qua proxy bị timeout sau 100 giây | Thấp | Log realtime (UI-06) dùng SSE/WebSocket, Cloudflare hỗ trợ; job dài chạy nền qua BullMQ |
| Mẫu preview URL mặc định của Coolify là nhiều cấp | Trung bình | Đổi mẫu preview URL khi làm GH-01 (Coolify → app → Preview Deployments → URL template) |
| Header IP client bị thay bằng IP Cloudflare | Thấp | API đọc `CF-Connecting-IP` cho audit log (API-07) |

## Việc kéo theo

- PM: xoá bản ghi `api.pm`, `s3.pm`; tạo `api-pm`, `s3-pm` (A, proxied); SSL/TLS mode Full (strict)
- `docs/design/design.md`, `docs/plan/tasks.md`, runbook INF-04: đổi tên (đã sửa cùng ADR này)
- GH-01: đặt mẫu preview URL một cấp
