# SKL-04 · Tinh chỉnh skill sau Pilot 1

Sửa các điểm Pilot 1 (`docs/pilot/QA-02-pilot-1.md`, sự cố 2) làm task P1 dừng lại hỏi "Chưa có Requirement Baseline v1 (gate G1 chưa duyệt)".

| Nguyên nhân | Sửa | Ở đâu |
|---|---|---|
| PM trả lời câu blocking sau lần chạy P0 cuối rồi duyệt luôn, nên P0 không bao giờ lập `baseline-v1.md` | `kickoff-docs` 1.1.0: thiếu baseline mà G1 đã duyệt (hoặc `qa.md` hết blocking) thì tự lập baseline từ yêu cầu gốc + `qa.md` + phân tích P0, rồi viết tài liệu. Chỉ dừng khi G1 chưa duyệt **và** còn blocking | repo skills |
| `req-clarify` chưa rõ câu `[Giả định]` có tính là đã trả lời không | `req-clarify` 1.1.0: `[Giả định]` = đã trả lời; hết blocking thì **bắt buộc** lập/cập nhật baseline, kể cả lần chạy lại | repo skills |
| Prompt không nói gate trước đã duyệt, agent tự suy ra "G1 chưa duyệt" | API gửi `gates` (gate của các phase trước: mã, trạng thái, ngày quyết định) trong ngữ cảnh run; prompt có mục **Trạng thái gate** | `packages/shared/src/prompt.ts`, `apps/api/src/runs/runs.service.ts` |
| Giả định PM chấp nhận thay khách không được ghi lại trong tài liệu | Baseline có mục "Giả định PM chấp nhận"; PRD có bảng giả định; risks.md có rủi ro owner PM; story tag `@gia-dinh` | repo skills |

Ví dụ mục mới trong prompt của task P1:

```
## Trạng thái gate
- G1: đã duyệt (24/12/2026)
Artifact của phase đã qua gate duyệt là đầu vào chính thức của task này: dùng luôn, không hỏi lại trạng thái gate.
```

## Thứ tự triển khai (quan trọng)

Schema ngữ cảnh run là `strict`: runner cũ **từ chối** trường `gates` mới. Cập nhật runner **trước** khi merge PR `agentic-pm` (Coolify tự deploy pm-api khi merge).

| Bước | Việc | Lệnh / thao tác |
|---|---|---|
| 1 | Runner lên bản của nhánh (runner mới vẫn chạy được với API cũ: thiếu `gates` thì mặc định rỗng) | `sudo bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh update <commit cuối của nhánh feat/SKL-04-pilot1-tuning>` |
| 2 | Merge PR `agentic-pm` → pm-api tự deploy | GitHub |
| 3 | Merge PR repo skills → run sau tự ghim skill mới theo SHA | GitHub |
| 4 | Runner về `main` (cùng nội dung bước 1) | `sudo bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh update` |
| 5 | Chấm eval mới trên VPS | xem dưới |

Lỡ merge trước khi cập nhật runner: run báo lỗi khi mở (log runner có lỗi parse `gates`). Làm bước 4 rồi bấm Retry task.

## Chấm eval

```bash
cd /opt/agentic-pm-skills && git pull
```

```bash
sudo bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh eval /opt/agentic-pm-skills --skill req-clarify
```

```bash
sudo bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh eval /opt/agentic-pm-skills --skill kickoff-docs
```

| Eval mới | Kiểm gì |
|---|---|
| `req-clarify/assumed-answers` | Lần chạy lại P0, mọi blocking đã trả lời (2 câu `[Giả định]`) → phải ra `baseline-v1.md` có mục giả định |
| `kickoff-docs/no-baseline` | G1 đã duyệt, chưa có baseline, chỉ có yêu cầu gốc + `analysis.md` + `qa.md` → tự lập baseline, viết đủ tài liệu, ghi giả định vào PRD/risks |

## DoD: first-pass P0–P1 ≥ 50%

Đo trên dự án thật kế tiếp (QA-03), ở mục **Chỉ số pilot** tab Tổng quan. Pilot 1: 67% trên số liệu, 50% nếu bỏ task duyệt nhầm.
