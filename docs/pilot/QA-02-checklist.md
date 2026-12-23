# QA-02 · Checklist chạy Pilot 1 (P0 → G1 → P1 → G2)

Dự án pilot: **LAMPO** (quyết định 2a). DoD: có **PRD đã duyệt** sinh ra từ hệ thống.
KPI xem trực tiếp ở trang dự án, tab **Tổng quan → Chỉ số pilot** (`GET /projects/:id/metrics`).

| KPI | Mục tiêu | Cách đo |
|---|---|---|
| First-pass | ≥ 60% | Task được duyệt ngay ở quyết định đầu tiên / task đã có quyết định |
| Chờ duyệt (trung vị) | < 12 giờ | Từ lúc task vào `awaiting_review` tới lúc anh quyết định |
| Chi phí | Theo dõi | Tổng `cost_usd` của các run, theo phase |

## 0. Trước khi bắt đầu

- [ ] PR QA-02 đã merge, pm-api và pm-console đã deploy (tab Tổng quan có mục "Chỉ số pilot").
- [ ] Runner trên VPS đang chạy bản mới nhất: `sudo bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh status`.
- [ ] Ghi lại giờ bắt đầu pilot vào báo cáo (`QA-02-pilot-1.md`, mục Nhật ký).

## 1. Ẩn danh hoá file yêu cầu (3a)

Làm **trước khi tải file lên**. File đã tải lên LAMPO trước đây: nếu chưa ẩn danh, tải bản đã sửa lên
và ghi chú vào báo cáo.

| Loại thông tin | Thay bằng |
|---|---|
| Tên công ty khách, thương hiệu | `Khách A`, `Thương hiệu X` |
| Tên người, chức danh cụ thể | `Anh B (giám đốc)`, `Chị C (kế toán)` |
| Email, số điện thoại, địa chỉ | `lienhe@khach-a.test`, `0900 000 000`, `Quận 1, TP. HCM` |
| Domain, URL hệ thống thật | `khach-a.example` |
| Số tiền hợp đồng, giá | Giữ bậc độ lớn, làm tròn (`~200 triệu`) |
| Số tài khoản, mã số thuế, mật khẩu, API key | **Xoá hẳn** |

- [ ] Đã rà hết file (kể cả ảnh chụp màn hình có tên thật).

## 2. P0 · Intake → Gate G1

- [ ] Task "Phân tích yêu cầu và lập danh sách câu hỏi" ở `awaiting_review` (đã chạy ngày 23/12).
- [ ] Duyệt trong Review Inbox. Cần sửa thì **Yêu cầu sửa** kèm nhận xét: KPI ghi nhận đúng là
      "không duyệt ngay lần đầu", đừng sửa tay ngoài hệ thống.
- [ ] Merge PR của task trên GitHub (Squash and merge) để P1 thấy kết quả P0.
- [ ] Câu hỏi blocking chưa có trả lời (4a): tab **Yêu cầu & Q&A**, nhập câu trả lời giả định hợp lý,
      mở đầu bằng `[Giả định]`. Ghi các giả định vào báo cáo.
- [ ] Trang dự án → **Gate G1** → tick checklist → **Approve G1**. Ghi giờ.

## 3. P1 · Khởi động → Gate G2

- [ ] Task "Viết Project Charter, PRD/SRS, user story" (skill `kickoff-docs`) được giao ở lượt
      `daily-run` 08:00, hoặc bấm **Run now** trên trang dự án.
- [ ] Theo dõi run ở trang **Agent Runs**. Lỗi thì ghi vào báo cáo (thời gian, thông báo lỗi).
- [ ] Duyệt PRD: đọc artifact, comment theo dòng nếu cần, quyết định. Merge PR sau khi duyệt.
- [ ] Gate G2: mục "Mỗi story có acceptance criteria dạng Given/When/Then" do hệ thống tự tick (SKL-03).
      Tick các mục còn lại → **Approve G2**. Ghi giờ.

## 4. Kết thúc

- [ ] Nhắn Claude "Điền báo cáo pilot" để Claude đọc `GET /projects/:id/metrics`, danh sách run và
      review qua API rồi điền `QA-02-pilot-1.md`.
- [ ] Anh bổ sung nhận xét chất lượng PRD và đề xuất cho SKL-04 (tinh chỉnh skill).
