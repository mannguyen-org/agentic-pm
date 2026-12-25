# Báo cáo Pilot 1 · P0–P1 trên yêu cầu thật (QA-02)

> Trạng thái: **xong**. PRD đã duyệt qua Gate G2 lúc 12:39 ngày 25/12/2026. PM đánh giá: đủ điều kiện duyệt QA-02.
> Giờ trong báo cáo là giờ Việt Nam. Số KPI lấy từ mục "Chỉ số pilot" trên Console (`GET /projects/:id/metrics`) lúc 12:42 ngày 25/12; mốc thời gian lấy từ log API.

| Mục            | Giá trị                                                                     |
| -------------- | --------------------------------------------------------------------------- |
| Dự án          | LAMPO                                                                       |
| Bắt đầu        | 20/12/2026 (task P0 chạy lần đầu)                                           |
| Kết thúc       | 25/12/2026 12:39 (Approve G2)                                               |
| Kết quả DoD    | **Đạt**: PRD/SRS, Project Charter, user story do agent BA viết, PM duyệt, G2 approved |
| Phase hiện tại | P2 · Thiết kế (task architect và designer đang chờ chạy)                    |

## KPI (design §15.1)

| KPI                            | Mục tiêu | Kết quả                                  | Đạt?                    |
| ------------------------------ | -------- | ---------------------------------------- | ----------------------- |
| First-pass approval rate       | ≥ 60%    | 67% (2/3 task duyệt ngay)                | Đạt trên số liệu, xem ghi chú |
| Thời gian chờ duyệt (trung vị) | < 12 giờ | 1,25 giờ · lâu nhất 32,9 giờ · 1 lần quá 12 giờ | Đạt                     |
| Chi phí P0                     | Theo dõi | $3.2                                     |                         |
| Chi phí P1                     | Theo dõi | $19.1                                    |                         |
| Tổng chi phí                   | Theo dõi | $22.3 cho 12 run                         |                         |
| Run lỗi / tổng run             | Theo dõi | 6/12                                     | Cao, xem sự cố 1        |

**Ghi chú về first-pass:** 1 trong 2 task "duyệt ngay" là task P1 bị **duyệt nhầm** (agent chưa viết tài liệu, xem sự cố 3). Bỏ task này thì first-pass thực là 1/2 (50%), dưới mục tiêu. Task làm lại `[G2] Làm lại: Viết Project Charter…` cần 2 lần "Yêu cầu sửa" mới đạt.

**Ghi chú về chờ duyệt:** lần chờ 32,9 giờ là task P0 (vào `awaiting_review` ngày 23/12, duyệt chiều 24/12), trùng lúc sửa runner và chờ PR.

**Ghi chú về chi phí:** P1 chiếm 86% chi phí do chạy 4 lần (1 lần 35 giây + 3 lần làm lại 8–15 phút). Run lỗi chủ yếu là các run P0 ngày 20–23/12 lỗi `fetch failed` trước bản sửa runner.

## Nhật ký

| Thời điểm          | Sự kiện                                                                                       | Ghi chú                                                     |
| ------------------ | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| 20–23/12           | Task P0 lỗi `fetch failed` nhiều lần                                                          | Runner tải file yêu cầu không qua proxy; sửa ở PR #45       |
| 23/12              | Task P0 → `awaiting_review`, agent soạn 12 câu hỏi cho khách                                  |                                                             |
| 24/12 15:28–15:32  | PM trả lời 12 câu hỏi (giả định ghi `[Giả định]`), duyệt task P0                              |                                                             |
| 24/12 15:33        | Approve G1, bấm Run now                                                                       | Task P1 vào hàng đợi                                        |
| 24/12 15:33–15:45  | Runner không nhận task                                                                        | Sự cố 1; khởi động lại runner lúc 15:45 thì nhận ngay       |
| 24/12 15:45        | Run P1 chạy 35 giây, agent hỏi "chưa có Requirement Baseline v1"                              | Sự cố 2                                                     |
| 24/12 chiều        | PM duyệt nhầm task P1                                                                         | Sự cố 3; thêm nút "Yêu cầu làm lại" ở Gate (PR #48, merge 16:15) |
| 24/12 chiều        | Gate G2 → Yêu cầu làm lại → task `[G2] Làm lại…` chạy, agent hỏi thêm câu hỏi                 |                                                             |
| 24/12 18:29–18:32  | PM trả lời câu hỏi mới, "Yêu cầu sửa" task làm lại                                            |                                                             |
| 24/12 18:33–21:06  | Bấm Run now 3 lần không có tác dụng                                                           | Sự cố 4; sửa ở PR #49 (merge 02:34 ngày 25/12)              |
| 25/12 09:30–09:45  | Run làm lại lần 1 (khoảng 15 phút)                                                            |                                                             |
| 25/12 10:45–10:55  | Yêu cầu sửa → Run now → run lần 2 (khoảng 10 phút)                                            | Run now chạy lại task "Cần sửa" ngay: bản sửa PR #49 hoạt động |
| 25/12 10:59–11:08  | Yêu cầu sửa → Run now → run lần 3 (khoảng 8 phút)                                             |                                                             |
| 25/12 12:39        | Duyệt task, tick checklist G2 (mục Gherkin hệ thống tự tick), **Approve G2**                  | DoD đạt; P2 mở                                              |

## Giả định thay cho câu trả lời của khách

Các câu hỏi blocking khách chưa trả lời được PM nhập câu trả lời giả định, mở đầu bằng `[Giả định]`, ở tab **Yêu cầu & Q&A** của dự án (12 câu sau P0, thêm một đợt sau lần làm lại đầu tiên). Danh sách đầy đủ xem trên Console. Không chép vào đây vì repo public.

## Sự cố

| # | Vấn đề                                                                                                   | Mức độ | Xử lý                                                                                       |
| - | -------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------- |
| 1 | Runner treo âm thầm, không nhận job sau khi gateway (HAProxy) cắt kết nối Redis không hoạt động (`cD`, 2 giờ) | Cao    | Tạm thời: khởi động lại runner. **Cần sửa:** keepalive/tự kết nối lại ở worker hoặc tăng timeout Redis của gateway |
| 2 | Không có bước tạo **Requirement Baseline v1** (design §6); prompt P1 không nói G1 đã duyệt nên agent dừng lại hỏi | Cao    | Tạm thời: nhận xét chỉ rõ baseline = file yêu cầu + `qa.md` + phân tích P0. **Cần sửa:** sinh `baseline-v1.md` khi approve G1, prompt P1 nêu trạng thái gate |
| 3 | Task duyệt nhầm không quay lại được (`approved` là trạng thái cuối); Console không có thao tác yêu cầu làm lại ở gate | Trung bình | Đã sửa: nút "Yêu cầu làm lại" ở hộp thoại Gate (PR #48)                                    |
| 4 | Run now không chạy lại task `changes_requested`; phải chờ job `rework-run` 13:00                         | Trung bình | Đã sửa: Run now requeue task "Cần sửa" (PR #49)                                             |
| 5 | Mục "Chỉ số pilot" ẩn khi gọi API lỗi, PM không biết là lỗi hay chưa có bản mới                         | Thấp   | **Cần sửa:** hiện trạng thái lỗi kèm nút Thử lại                                            |
| 6 | Task P0 lỗi `fetch failed` (runner tải file yêu cầu không qua proxy)                                     | Cao    | Đã sửa trước pilot (PR #45)                                                                  |

## Nhận xét của PM

- Đủ điều kiện duyệt QA-02.
- Các **trang chi tiết** vẫn chưa có.
- **Trang chỉnh sửa thông tin** cũng chưa có.
- Mọi thứ đang chạy theo **happy case**: các tình huống lệch (duyệt nhầm, runner treo, task cần sửa nhiều lần) đều phải xử lý tay hoặc sửa nóng trong lúc pilot.

## Đề xuất cho SKL-04 (tinh chỉnh skill)

| Skill          | Đề xuất                                                                                                     | Lý do                         |
| -------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `kickoff-docs` | Không dừng khi thiếu file baseline: coi file yêu cầu gốc + `docs/requirements/qa.md` + phân tích P0 đã duyệt là baseline, tạo `docs/00-requirements/baseline-v1.md` trước khi viết tài liệu | Sự cố 2: run 35 giây không ra tài liệu |
| `kickoff-docs` | Câu `[Giả định]` trong `qa.md` là quyết định PM đã chấp nhận, ghi vào mục Giả định/Rủi ro của PRD          | Pilot dùng giả định thay khách |
| `req-clarify`  | Cuối P0, khi hết câu hỏi blocking, xuất `baseline-v1.md` theo design §6                                     | Thiết kế có bước này nhưng chưa skill nào làm |
| Prompt runner  | Nêu trạng thái gate trước (ví dụ "G1 đã duyệt ngày …") và đường dẫn baseline                                | Agent tự suy ra "G1 chưa duyệt" |

## Đề xuất cải thiện sản phẩm (đưa vào backlog)

| # | Việc                                                                                          | Từ đâu          |
| - | --------------------------------------------------------------------------------------------- | --------------- |
| 1 | Sửa runner treo khi mất kết nối Redis qua gateway (keepalive, tự kết nối lại, cảnh báo)        | Sự cố 1         |
| 2 | Sinh Requirement Baseline v1 khi approve G1; prompt nêu trạng thái gate                        | Sự cố 2         |
| 3 | Trang chi tiết (task, run, artifact) và trang chỉnh sửa thông tin dự án                        | Nhận xét PM     |
| 4 | Xử lý các nhánh lỗi trên Console: trạng thái lỗi + Thử lại, hoàn tác thao tác nhầm có xác nhận | Nhận xét PM, sự cố 3, 5 |
| 5 | KPI first-pass loại trừ hoặc đánh dấu task đã được yêu cầu làm lại ở gate                      | Ghi chú first-pass |
