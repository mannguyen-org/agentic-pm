---
description: Bắt đầu một việc theo ID trong kế hoạch (vd /task API-04)
argument-hint: <TASK-ID>
---
Làm việc **$ARGUMENTS** theo đúng quy trình trong CLAUDE.md:

1. Đọc mục `### $ARGUMENTS` trong `docs/plan/tasks.md` (các bước, phụ thuộc, DoD). Chỉ đọc phần liên quan trong `docs/design/design.md`.
2. Kiểm tra trạng thái các việc phụ thuộc trong `PROGRESS.md`. Nếu có việc chưa `done`, dừng lại và báo.
3. Trình bày ngắn: kế hoạch thực hiện, file sẽ tạo/sửa, cách kiểm chứng DoD. **Chờ PM đồng ý** rồi mới code.
   Nếu việc có thay đổi giao diện Console: vẽ mock UI trước (artboard trong canvas thiết kế Console), gửi link, **chờ PM duyệt mock** rồi mới code.
4. Tạo branch `feat/$ARGUMENTS-<slug>`, làm theo TDD với domain logic, commit theo Conventional Commits có kèm ID.
5. Chạy lint, typecheck, test. Cập nhật `PROGRESS.md` (trạng thái `review`, giờ thực tế, ghi chú).
6. Tổng kết bằng bảng: bước nào đã xong, DoD đạt/chưa, việc tiếp theo đề xuất.
