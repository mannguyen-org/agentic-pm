# ADR-002 · Dùng Garage thay MinIO làm artifact store

- **Ngày:** 12/12/2026
- **Trạng thái:** Đã chấp nhận
- **Người quyết định:** PM (Mẫn)
- **Thay cho:** "Artifact store: MinIO (S3 API)" trong `docs/design/design.md` mục 2–3, `CLAUDE.md` (Stack), INF-04 bước 2

## Bối cảnh

Lúc chạy INF-04 (12/12/2026), Coolify 4.7.10 trả 404 khi tạo service `minio`: danh sách 359 template one-click của bản này không còn MinIO. Các lựa chọn tương thích S3 còn lại:

| Phương án | Đánh giá |
|---|---|
| Garage (one-click) | Rust, nhẹ, single-node đủ cho MVP, S3 API, tự host trong mạng Docker nội bộ |
| SeaweedFS (one-click) | Mạnh nhưng nặng và phức tạp hơn nhu cầu |
| Cloudflare R2 | Không tốn RAM VPS, nhưng artifact (tài liệu khách hàng) nằm ở bên thứ ba, phụ thuộc mạng ngoài |
| MinIO qua docker-compose tự viết | Giữ đúng thiết kế, nhưng bản cộng đồng khó cập nhật bảo mật (theo ghi nhận lúc quyết định, chưa kiểm chứng lại) |

## Quyết định

Dùng **Garage** (template one-click của Coolify, `dxflrs/garage:v2.5.0`, `--single-node`) làm artifact store. Service tên `agentic-pm-garage`, bucket `artifacts`, truy cập nội bộ qua `http://garage-<uuid>:3900`, region `garage`.

Code chỉ nói chuyện qua S3 API (`S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`), nên không đổi gì ở API/Runner. Client S3 phải bật **path-style** (`forcePathStyle: true`) vì Garage single-node không cấu hình virtual-host domain.

## Hệ quả

**Được:** giữ nguyên tắc tự host và mạng nội bộ của thiết kế (runner gọi artifact store không ra Internet), tốn ít RAM hơn MinIO trên VPS 8 GB (ADR-001).

**Mất / rủi ro:**

| Rủi ro | Mức | Biện pháp |
|---|---|---|
| Không có web console như MinIO; quản trị bucket/key bằng CLI `garage` | Thấp | Ghi lệnh vào runbook INF-04; key mặc định do Coolify sinh, chỉ dùng cho bucket `artifacts` |
| Single-node, `replication_factor = 1`: mất volume là mất artifact | Trung bình | Thêm backup volume Garage lên R2 (theo dõi ở HRD-02, cùng đợt diễn tập restore) |
| Template Coolify có thể đổi phiên bản Garage | Thấp | Ghim image khi lên production (OPS-03) |
| Một số tính năng S3 ít dùng chưa có (vd. object lock) | Thấp | Thiết kế chỉ cần put/get/list/presigned URL |

## Việc kéo theo

- INF-04: script provision tạo Garage thay MinIO
- `docker-compose.dev.yml` (khi tạo): dùng Garage cho môi trường local
- `docs/design/design.md`, `CLAUDE.md`: đọc "MinIO" là "Garage" (đã thêm ghi chú)
