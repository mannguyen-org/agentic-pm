# SKL-03 · Skill kickoff-docs

Skill `kickoff-docs` (repo `agentic-pm-skills`, `skills/kickoff-docs/`) cho BA ở phase P1: từ `docs/requirements/baseline-v1.md` (đã qua G1) viết bộ tài liệu cho gate G2.

| Đầu ra (trong repo dự án) | Nội dung |
|---|---|
| `docs/01-kickoff/charter.md` | Mục tiêu, KPI, phạm vi, stakeholder, tiêu chí thành công, mốc |
| `docs/01-kickoff/prd.md` | Actor & quyền, chức năng theo epic (trỏ tới story), quy tắc, dữ liệu, tích hợp, NFR có con số, truy vết baseline → story |
| `docs/01-kickoff/stories/<epic>/<story>.feature` | Một file một story, tag MoSCoW (`@must/@should/@could/@wont`), mỗi scenario đủ Given/When/Then. Từ khoá Gherkin tiếng Anh, nội dung tiếng Việt |
| `docs/01-kickoff/plan.md` | WBS, ước lượng, milestone P2–P7, sprint plan |
| `docs/01-kickoff/risks.md` | Risk register (owner) + RACI |

Chưa có `baseline-v1.md`: từ 1.1.0 (SKL-04) agent tự lập baseline nếu G1 đã duyệt hoặc hết blocking; chỉ dừng hỏi khi G1 chưa duyệt và còn blocking. Xem `SKL-04-pilot1-tuning.md`.

## Kiểm story tự động (DoD: 100% story có Given/When/Then)

| Bước | Ai | Việc |
|---|---|---|
| 1 | Runner, sau run có `task.skill = kickoff-docs` | Đọc mọi `docs/01-kickoff/stories/**/*.feature`, kiểm từng file (`packages/shared/src/story-check.ts`): có `Feature:`, ≥ 1 `Scenario`, mọi scenario có Given/When/Then (`Background` góp, `And/But/*` kế thừa, docstring/bảng/comment không tính). Thiếu tag MoSCoW chỉ là cảnh báo. Log run: `kiểm story: x/y story có Given/When/Then` |
| 2 | Runner → API | Gửi kèm `storyCheck: {total, withAc, problems, warnings}` trong `POST /runs/:id/complete` |
| 3 | API | PR body có mục "Kiểm story (Gherkin)" (✅/❌ và danh sách lỗi). Nếu gate của phase có mục `stories_gherkin` và đang open: ghi `storiesTotal`, `storiesWithoutAc` vào `gate.metrics`, tick lại (đạt khi có ≥ 1 story và 0 story thiếu), audit `gate.metrics` kèm `runId` |
| 4 | PM | Story thiếu AC → mục G2 không tick, không approve được G2. Request changes task, agent sửa ở lần chạy sau (runner kiểm lại) |

`stories_gherkin` giờ là mục **auto** (PM không tick tay). PM/scheduler vẫn gửi được số liệu tay: `POST /gates/:id/metrics {"storiesTotal": n, "storiesWithoutAc": 0}`.

**Dự án tạo trước SKL-03:** checklist G2 đã lưu với `stories_gherkin` là mục tick tay, nên API không tự tick; PM tick tay như cũ. Dự án mới tự động.

## Chấm eval trên VPS

Repo skills có 2 bộ trong `skills/kickoff-docs/evals/` (baseline shop online, baseline nghỉ phép HR), mỗi bộ 10 tiêu chí (story phủ chức năng, ngoại lệ, giá trị biên, NFR, kế hoạch, RACI…), `passScore` 0.8. Từ SKL-03, eval **đạt** khi đủ điểm giám khảo **và** đúng cấu trúc (với kickoff-docs: đủ 4 tài liệu, có story, 100% story có Given/When/Then, risks.md có RACI).

Sau khi merge PR của repo skills:

```bash
cd /opt/agentic-pm-skills && git pull
```

```bash
sudo bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh eval /opt/agentic-pm-skills --skill kickoff-docs
```

DoD đạt khi cả 2 dòng ✅ và cột Cấu trúc 8/8.
