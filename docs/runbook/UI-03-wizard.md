# UI-03 · Wizard tạo dự án

Trang `/projects/new` (nút **Tạo dự án** trên Dashboard). Năm bước, rồi bấm **Tạo & chạy**.

## Các bước

| Bước | Nhập gì | Đi vào đâu |
|---|---|---|
| 1. Thông tin | Mã (chữ IN HOA, số, gạch ngang, 2–32 ký tự), tên, khách mới (tên + email), hạn mong muốn, mô tả ngắn | `code`, `name`, `customer`; hạn + mô tả + khách vào file `mo-ta-du-an.md` |
| 2. Yêu cầu | Kéo thả hoặc chọn file: PDF, DOCX, MD, TXT, PNG, JPG, WEBP, tối đa 50 MB mỗi file | File yêu cầu của dự án (Garage S3) |
| 3. Stack & Coolify | Template repo, database, dịch vụ phụ, môi trường, backup | `techStack` (JSON). Repo GitHub tạo ngay; môi trường Coolify tạo ở CF-02 |
| 4. Agent & Budget | Ngân sách triệu token, hoặc không giới hạn | `tokenBudget` (null = không giới hạn). Danh sách agent chỉ để xem |
| 5. Xác nhận | Xem lại rồi bấm Tạo & chạy | |

Bước 2 cần ít nhất một file, hoặc có mô tả ngắn ở bước 1.

## Trình tự khi bấm Tạo & chạy

1. `POST /projects` với `startFirstPhase: false`: tạo dự án, repo, task P0 ở trạng thái **draft** (Analyst chưa chạy).
2. Mỗi file (gồm `mo-ta-du-an.md`): `POST /projects/:id/requirements` → PUT lên URL presign → `POST …/complete`.
3. `POST /projects/:id/start`: đưa task P0 vào hàng đợi và giao ngay cho agent. Ghi audit `project.start`.

| Tình huống | Console làm gì |
|---|---|
| Mã đã có dự án dùng (409) | Quay về bước 1, báo mã trùng. Chưa có gì được tạo |
| Một file tải lỗi | Dự án đã tạo. Hiện file lỗi; **Thử lại** chỉ tải lại file đó, **Bỏ qua file lỗi & chạy** để start luôn. Không tạo trùng dự án |
| Start lỗi (vd. Redis) | Bấm **Thử lại** chỉ gọi lại start |
| Xong | Màn kết quả: trạng thái repo (và cảnh báo), file đã tải, số task P0 đã vào hàng đợi |

## API mới

| API | Ghi chú |
|---|---|
| `POST /projects` thêm `startFirstPhase` (mặc định `true`) | Client cũ không đổi hành vi |
| `POST /projects/:id/start` (PM) | Đưa task draft của phase hiện tại (đủ phụ thuộc) vào hàng đợi, trả `{queued, waiting}`. Gọi lại trả `queued: []`. Dự án tạm dừng → 409 |

Không migration.

## Kiểm sau khi deploy

1. Mở Console → **Tạo dự án**, tạo một dự án thử có một file PDF nhỏ.
2. Màn kết quả báo "Đã tạo repo GitHub" và "P0 · Intake đã vào hàng đợi".
3. Nếu file lỗi với lỗi lưu trữ: kiểm CORS của bucket có origin Console (`CORS_ORIGINS` của `pm-api`, xem runbook API-03).
4. Nếu start báo lỗi 503: kiểm `REDIS_URL` của `pm-api`.
