# SKL-02 · Skill req-clarify

Skill `req-clarify` (repo `agentic-pm-skills`, `skills/req-clarify/`) cho Analyst ở phase P0: đọc yêu cầu gốc của khách, soi theo khung 8 mục, ra 3 tài liệu và danh sách câu hỏi cho PM.

| Đầu ra (trong repo dự án) | Nội dung |
|---|---|
| `docs/requirements/completeness-matrix.md` | 8 mục × trạng thái Đủ / Thiếu / Mơ hồ / Mâu thuẫn, kèm dẫn chứng |
| `docs/requirements/questions.md` | Câu hỏi mã `Q-01…`, chia blocking / không blocking, có phương án gợi ý |
| `docs/requirements/analysis.md` | Tóm tắt, actor, chức năng, dữ liệu, tích hợp, NFR, ràng buộc, rủi ro & giả định |
| `docs/requirements/baseline-v1.md` | Chỉ khi không còn câu blocking nào chưa trả lời |
| `.agent/result.json` → `open_questions` | Câu hỏi mới, mỗi câu `{text, blocking}`; API tạo thành câu hỏi của dự án |

Khung 8 mục: Mục tiêu & phạm vi · Actor & phân quyền · Chức năng (cả luồng ngoại lệ) · Dữ liệu (migrate, PII) · Tích hợp · NFR (cả Nghị định 13/2023, hoá đơn điện tử) · Ràng buộc · Rủi ro & giả định. Đầu ra bằng tiếng Việt, giữ nguyên thuật ngữ của khách.

## Luồng dữ liệu vào agent

| Bước | Ai | Việc |
|---|---|---|
| 1 | PM | Upload file yêu cầu (`POST /projects/:id/requirements` → PUT lên S3 → `…/:fid/complete`), tạo task phase P0 với `skill: "req-clarify"` |
| 2 | API, khi runner mở run | Thêm `inputs` vào ngữ cảnh: mọi file yêu cầu đã upload (có sha256) kèm URL tải ký sẵn 15 phút, và toàn bộ câu hỏi của dự án (trạng thái, câu trả lời). Audit `run.open` chỉ ghi số lượng, không ghi URL |
| 3 | Runner | Tải hết file, kiểm sha256, ghi vào `docs/requirements/original/<tên an toàn>`; dựng `docs/requirements/qa.md` từ câu hỏi; commit `chore(inputs): …` nếu có thay đổi. Log run: `đã đồng bộ N file yêu cầu, M câu hỏi…` |
| 4 | Runner → Claude | Prompt có mục "Yêu cầu & Q&A" liệt kê đường dẫn (không có URL) |
| 5 | API, khi run xong | Mỗi `open_questions` thành một câu hỏi `open`, giữ cờ `blocking`. PR body đánh dấu `[blocking]` |

PM trả lời câu hỏi (`POST /projects/:id/questions/:qid/answer`) rồi cho task chạy lại: lần sau `qa.md` có câu trả lời, agent cập nhật tài liệu và chỉ hỏi câu mới.

| Tình huống | Kết quả |
|---|---|
| Chưa cấu hình S3 nhưng dự án có file | Run vẫn chạy, log ghi "Chưa cấu hình kho file (S3)…" |
| Tải file lỗi / sai sha256 | Run fail (không dùng file hỏng), task retry theo RUN-01 |
| File DOCX, PDF scan agent không đọc được | Agent hỏi một câu blocking xin bản text |
| Agent trả `open_questions` dạng chuỗi (kiểu cũ) | Vẫn nhận, coi là không blocking |

## Chấm DoD: eval trên VPS

DoD: phát hiện ≥ 80% điểm thiếu đã cài sẵn. Repo skills có 3 bộ mẫu trong `skills/req-clarify/evals/` (shop online, đặt lịch phòng khám, nghỉ phép HR), mỗi bộ cài 10 điểm thiếu / mơ hồ / mâu thuẫn, `passScore` 0.8.

`scripts/eval.mjs` cho agent chạy skill trên từng bộ trong repo git tạm, rồi một lần gọi Claude khác làm giám khảo chấm từng điểm (ghi chung chung hoặc tự giả định thay vì hỏi thì không tính). Chạy bằng image và tài khoản Claude của runner, qua egress như job thật.

**Lần đầu (root trên VPS):** clone repo skills (private). Khi git hỏi mật khẩu, dán một fine-grained token chỉ đọc `Contents` của repo `agentic-pm-skills` (ô nhập không hiện ký tự; không dán token vào chat).

```bash
git clone https://github.com/mannguyen-org/agentic-pm-skills /opt/agentic-pm-skills
```

**Chạy eval** (trước khi merge thì checkout branch của PR). Runner phải đang chạy và đã `runnerctl.sh update` lên bản có lệnh `eval`.

```bash
git -C /opt/agentic-pm-skills fetch origin && git -C /opt/agentic-pm-skills checkout feat/SKL-02-req-clarify && git -C /opt/agentic-pm-skills pull
```

```bash
sudo bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh eval /opt/agentic-pm-skills --skill req-clarify
```

Mất khoảng 5–15 phút mỗi bộ, chạy lần lượt. Tuỳ chọn thêm sau `--skill`: `--eval shop-online` (một bộ), `--model opus`, `--judge-model opus`, `--max-turns 60`.

**Đọc kết quả:** bảng cuối có cột Phát hiện, Điểm, Đạt. DoD đạt khi cả 3 dòng ✅ (điểm ≥ 80%). Dòng ❌ có mục "Bỏ sót" ghi điểm nào bị lỡ và lý do của giám khảo: gửi lại cho Claude để sửa `SKILL.md` (tăng version patch/minor), rồi chạy lại.
