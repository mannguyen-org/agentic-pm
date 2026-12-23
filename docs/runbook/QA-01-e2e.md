# QA-01 · E2E full stack của Console

E2E chạy trên stack thật: **API + Postgres + Redis + Garage (S3)**. Không dùng route mock như bộ
`apps/console/e2e`. Có hai thành phần giả để không cần mạng ngoài và không tốn token:

| Thành phần | Thật hay giả | Ghi chú |
|---|---|---|
| Postgres 16, Redis 7 | Thật (`docker-compose.e2e.yml`) | DB nằm trên tmpfs, reset mỗi lượt chạy |
| Garage (kho S3) | Thật, cùng loại với production (ADR-002) | Bucket và key tạo bằng `infra/e2e/up.sh`. Wizard upload thẳng từ trình duyệt bằng presigned PUT |
| API, Console | Thật, chạy từ bản build | Biến môi trường do `infra/e2e/stack.sh` đặt |
| GitHub | **Giả**: `apps/api/src/test/fake-github.ts` | API trỏ tới qua `GITHUB_API_URL`. Cấp token, tạo repo từ template, mở PR, trả file của PR |
| Runner | **Giả**: `apps/runner/src/test/fake-runner.ts` | Nhận job từ BullMQ thật, gọi đúng các endpoint runner (start, mở run, log, upload artifact, finish, complete). Tải file yêu cầu từ Garage. Không gọi git hay Claude |

## Kịch bản (`apps/console/e2e-full/pm-flow.spec.ts`)

1. Đăng nhập email, mật khẩu và mã TOTP. Test tự sinh mã từ khoá cố định chỉ dùng cho test.
2. Wizard tạo dự án và tải `yeu-cau.md`; thấy "Đã tạo repo GitHub" và "P0 · Intake đã vào hàng đợi".
3. Runner giả chạy task P0, task xuất hiện trong Review Inbox.
4. Màn duyệt: tóm tắt nêu đúng 2 file yêu cầu (gồm `mo-ta-du-an.md` wizard sinh từ mô tả), câu hỏi
   của agent, link PR ở tab Diff. Bấm **Duyệt & tiếp tục**.
5. Trang dự án: mở Gate G1. Mục tự động "Không còn câu hỏi blocking" đã đạt; tick 3 mục còn lại rồi
   **Approve G1**.
6. Dự án sang **P1 · Khởi động**, có task "Viết Project Charter, PRD/SRS, user story".

## Chạy trên máy

Cần Docker, pnpm, Chromium của Playwright.

```bash
pnpm test:e2e:full
```

Lệnh này dựng hạ tầng (cổng 5433, 6380, 3900), build api, runner, console, chạy Playwright rồi xoá
container. Các biến hữu ích:

| Biến | Tác dụng |
|---|---|
| `E2E_KEEP=1` | Giữ container sau khi chạy để xem log: `docker compose -f docker-compose.e2e.yml logs` |
| `PW_CHROMIUM_PATH` | Dùng Chromium có sẵn thay cho bản Playwright tải về |
| `E2E_API_PORT`, `E2E_CONSOLE_PORT`, `E2E_GITHUB_PORT` | Đổi cổng 4100, 3101, 4010 nếu bị trùng |

Chạy lại nhanh khi hạ tầng đã lên và đã build: `cd apps/console && npx playwright test -c playwright.full.config.ts`.

## CI

Job **E2E full stack** trong `.github/workflows/ci.yml` chạy song song với job Console, sau job
check. Khi lỗi: xem log hạ tầng trong bước "Log hạ tầng khi lỗi" và tải artifact
`playwright-report-full`.

## Xử lý sự cố

| Triệu chứng | Nguyên nhân thường gặp |
|---|---|
| `[fake-github] chưa hỗ trợ GET …` trong log | API gọi một route GitHub mới. Thêm route vào `fake-github.ts` |
| Task không vào Inbox sau 60 giây | Runner giả lỗi: tìm dòng `[fake-runner] job … lỗi` trong log WebServer |
| Garage không lên (`Address family not supported`) | Máy không có IPv6: `garage.toml` đã bind `0.0.0.0`, kiểm lại nếu sửa file |
| Đăng nhập báo sai mã | Đồng hồ máy lệch nhiều so với giờ thật |
