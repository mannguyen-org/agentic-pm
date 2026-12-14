# API-05 · Phase & Gate engine

Luật nằm ở `packages/shared`:
- `phase-tasks.ts`: sinh task theo template.
- `gate-engine.ts`: checklist, tự tick, readiness, hành động ở gate.
- `lifecycle.ts`: `PHASE_TEMPLATES` và `GATE_CHECKLISTS`.

API ở `apps/api/src/{gates,workflow}`.

Lựa chọn PM duyệt 14/12:
- **1a:** template là hằng số TypeScript, không dùng YAML.
- **2a:** task sinh ra được `queued` ngay nếu qua guard, nếu không thì giữ `draft`.
- **3a:** request changes tạo task làm lại mới, không mở lại task cũ.
- **4a:** reject là No-Go: dự án `paused`, có `reopen` để mở lại.

## Vòng đời phase
```
tạo dự án → P0 active + task P0 (queued)
mọi task của phase approved/rejected → phase awaiting_gate (tự động)
PM approve gate → phase approved, phase sau active, sinh task theo template
PM request changes → task làm lại (queued), phase quay lại active
PM reject → gate rejected, dự án paused; reopen → gate open, dự án active
```

- P7 không có gate nên không bao giờ chuyển sang `awaiting_gate`.
- Phase không `active` thì không tạo hay queue task được (guard `phase_active` của API-04).

## Template (design 4.1)
| Phase | Task (role:skill) | Phụ thuộc trong phase |
|---|---|---|
| P0 | analyst:req-clarify | |
| P1 | ba:kickoff-docs | |
| P2 | architect:system-design, designer:ui-design, security:threat-model | threat-model chờ system-design |
| P3 | developer:tdd-implement, reviewer:code-review | code-review chờ tdd-implement |
| P4 | tester:test-automation, tester:perf-test | |
| P5 | security:security-review, sre:ops-readiness | |
| P6 | release:release | |
| P7 | sre:ops-monitor, reporter:ops-monitor | |

Task chờ phụ thuộc được tạo ở `draft`; khi phụ thuộc đã approved thì scheduler hoặc PM bắn `queue`.

Muốn đổi template: sửa `PHASE_TEMPLATES` rồi deploy. Chỉ phase mở **sau** lần deploy đó mới dùng template mới.

## Checklist gate
Mỗi mục có dạng `{ key, item, checked, auto }`:
- Mục `auto` tự tick theo số liệu, PM không tick tay được (400).
- Mục còn lại PM tick qua `PATCH /gates/:id/checklist`.

| Mục auto | Gate | Điều kiện tick | Nguồn số liệu |
|---|---|---|---|
| `no_blocking_questions` | G1 | 0 câu hỏi blocking chưa trả lời | API tự đếm |
| `ci_green` | G4 | `ciPassed = true` | `POST /gates/:id/metrics` |
| `coverage_80` | G4 | `coverage ≥ 80` | như trên |
| `no_review_blockers` | G4 | `reviewBlockers = 0` | như trên |
| `preview_running` | G4 | `previewHealthy = true` | như trên |
| `e2e_pass` | G5 | `e2ePassRate = 100` | như trên |
| `no_critical_high_bugs` | G5 | `openCriticalHighBugs = 0` | như trên |
| `no_critical_high_vulns` | G6 | `openCriticalHighVulns = 0` (đã trừ exception được ký) | như trên |
| `smoke_pass` | G7 | `smokePassed = true` | như trên |

- Hiện runner, scheduler hoặc PM gửi số liệu. Các việc GH-xx, SEC-xx sau này sẽ nối webhook CI và kết quả quét vào endpoint này.
- Số liệu gửi sau ghi đè số liệu cũ (gộp theo từng trường).
- Thiếu số liệu thì mục auto chưa tick.

## Endpoint
| Endpoint | Quyền | Ghi chú |
|---|---|---|
| `GET /gates/:id` | mọi role | Checklist đã tính lại, `metrics`, `readiness: {ready, blockers[]}` |
| `PATCH /gates/:id/checklist` | PM | `{key, checked}` |
| `POST /gates/:id/metrics` | PM, scheduler, runner | Ít nhất một trường; coverage và e2ePassRate trong 0–100 |
| `POST /gates/:id/approve` | PM | `{feedback?}` |
| `POST /gates/:id/request-changes` | PM | `{feedback, taskIds[]}`: chỉ task của phase này đã approved/rejected |
| `POST /gates/:id/reject` | PM | `{feedback}` bắt buộc |
| `POST /gates/:id/reopen` | PM | Chỉ khi gate đang `rejected` |

`readiness.blockers` (và `error.details` khi approve trả 409) gồm:
- `gate_not_open`
- `project_not_active`
- `phase_not_awaiting_gate`
- `checklist:<key>` cho từng mục chưa tick

Gate đã quyết định thì PATCH checklist và gửi metrics trả 409. `GET /projects/:id` cũng trả checklist đã tính lại.

## Ghi nhận
Mọi quyết định ở gate đều ghi trong cùng transaction:
- Dòng `review`, gắn `gate_id`, decision `approve` / `changes` / `reject`.
- Domain event: `gate.approved`, `gate.changes_requested`, `gate.rejected`, `gate.reopened`.
- Audit: `gate.approve`, `gate.request_changes`, `gate.reject`, `gate.reopen`, `gate.checklist`, `gate.metrics`.

Sự kiện phase: `phase.awaiting_gate`, `phase.started`, `phase.reopened`.

Mỗi thay đổi trên phase và gate khoá dòng `phase` bằng `SELECT … FOR UPDATE`. Nhờ vậy:
- Hai PM approve cùng lúc: một 200, một 409, task phase sau chỉ sinh một lần.
- Hai task cuối của phase approve cùng lúc vẫn chuyển phase sang `awaiting_gate` đúng.

## Migration `20261214195318_api05_gate_engine`
- Thêm cột `gate.metrics` (jsonb).
- Chuyển checklist cũ `[{item, checked}]` sang dạng mới, ghép theo mã gate và thứ tự mục. Mục tick tay giữ trạng thái cũ; mục auto bắt đầu chưa tick rồi API tính lại.
- Đã thử trên DB dev với một gate dạng cũ.
- Dự án tạo trước API-05 chưa có task P0: PM tạo tay qua `POST /projects/:id/tasks` nếu cần.

## Kiểm chứng DoD
```bash
pnpm --filter @agentic-pm/shared test:coverage   # gate-engine.ts, phase-tasks.ts ép 100% mọi chỉ số
DATABASE_URL=postgresql://… pnpm --filter @agentic-pm/api test:coverage   # e2e gates; src/{gates,workflow,tasks}/** ép 100% statements/functions/lines
```

E2E `gates.e2e.test.ts` kiểm:
- DoD: hoàn tất P0, approve G1 → P1 active, có đúng task `ba/kickoff-docs` ở trạng thái queued.
- Đi hết G1…G7 tới P7.

## Ngoài phạm vi
| Việc | Nội dung |
|---|---|
| GH-xx, SEC-xx | Webhook CI, coverage, kết quả quét gửi vào `/gates/:id/metrics` |
| API-06 | Review task kèm feedback, comment |
| API-08 | Scheduler tự queue task `draft` khi phụ thuộc xong; dự án `paused` thì không chạy job |
| RUN-01 | Phát outbox `domain_event` |
