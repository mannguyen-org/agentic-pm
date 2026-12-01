---
description: Tự review branch hiện tại so với DoD trước khi mở PR
---
Review các thay đổi trên branch hiện tại so với `main` (`git diff main...HEAD`).

Kiểm tra và trả lời bằng bảng (Đạt / Chưa / Ghi chú):
- DoD của việc (lấy ID từ tên branch, đối chiếu `docs/plan/tasks.md`)
- Test: có test cho logic mới chưa, test có chạy trước code không (xem thứ tự commit)
- Bảo mật: secrets, input validation, authz, audit log
- Quy ước trong CLAUDE.md
- OpenAPI và migration (nếu có)

Sau đó soạn sẵn tiêu đề và mô tả PR (có ID việc, tóm tắt, cách test, checklist DoD). Không push nếu PM chưa đồng ý.
