# RUN-04 · Xử lý kết quả run

Mã nguồn:
- Đọc `result.json`, kiểm tra artifact, dựng mô tả PR: `packages/shared/src/run-result.ts`.
- Mở PR bằng GitHub App: `packages/github-app/src/pulls.ts`.
- API: `apps/api/src/runs/run-results.service.ts`, gồm `POST /runs/:id/artifacts` và `POST /runs/:id/complete`.
- Runner: `apps/runner/src/{result,run-job,git}.ts`.

Lựa chọn PM duyệt 15/12:
- **1a:** API mở PR. Runner chỉ push branch. API dùng GitHub App với token thu hẹp về đúng repo, quyền `pull_requests: write` và `contents: read` (thiếu quyền đọc thì GitHub trả 422 "not all refs are readable"). Nếu branch đã có PR đang mở (khi rework), API cập nhật mô tả PR đó, không tạo PR mới.
- **2a:** runner xin URL ký sẵn rồi PUT thẳng file lên Garage. API không nhận nội dung file. Khi hoàn tất, API tự đọc file trên kho để lấy sha256.
- **3a:** artifact là file agent đặt trong `.agent/artifacts/` và khai trong `result.json`. Thư mục `.agent/` không bao giờ được commit, vì runner ghi nó vào `.git/info/exclude`.
- **4a:** mỗi mục `open_questions` thành một dòng Question của dự án (`blocking=false`, trạng thái `open`). PM trả lời trên Console.

## `.agent/result.json`
```json
{
  "summary": "Đã viết PRD v1",
  "tests_added": 4,
  "coverage": 87.5,
  "open_questions": ["Có cần SSO không?"],
  "artifacts": [{ "path": "docs/prd.md", "type": "doc" }]
}
```

| Trường | Bắt buộc | Giới hạn |
|---|---|---|
| `summary` | có | 1–4000 ký tự |
| `tests_added`, `coverage` | không | số nguyên ≥ 0; coverage 0–100 |
| `open_questions` | không | tối đa 20 câu, mỗi câu ≤ 2000 ký tự |
| `artifacts` | không | Tối đa 50 file, mỗi file ≤ 20 MB, tổng ≤ 100 MB. `type` là một trong `doc`, `diagram`, `mock`, `report`, `test`. `path` là đường dẫn tương đối trong `.agent/artifacts/`, không có `..`, chỉ chứa chữ, số và `. _ -` |

Đuôi file được nhận: `md, mmd, txt, csv, yaml, yml, html, json, xml, pdf, svg, png, jpg, jpeg, webp`. Agent ghi `pr_url` thì bị bỏ qua, vì API tự mở PR.

Runner cũng từ chối các trường hợp sau, để không lộ file hệ thống:
- symlink;
- thư mục;
- file rỗng;
- file nằm thật bên ngoài `.agent/artifacts/` (kể cả đi qua symlink của thư mục con).

## Luồng khi Claude thành công (thay bước 8 của RUN-03)
| Bước | Chi tiết |
|---|---|
| 1. Đọc kết quả | Thiếu hoặc sai `result.json`, hoặc artifact không hợp lệ: log `error` rõ lý do, run đóng với `failed`, không push. Queue retry sau 10 phút |
| 2. Upload | `POST /runs/:id/artifacts` `{files:[{path,type,size}]}` trả URL PUT (hạn 15 phút). Runner PUT kèm đúng `Content-Type`. Upload lỗi thì run tính là `failed` |
| 3. Push | Push branch `agent/<task>`. Không có `.agent/` trong commit |
| 4. Đóng run | `POST /runs/:id/finish`: token, chi phí, như RUN-03 |
| 5. Hoàn tất | `POST /runs/:id/complete` `{result}`. API làm lần lượt: (a) kiểm từng artifact có trên kho (thiếu → 422); (b) mở hoặc cập nhật PR (GitHub lỗi → 502, không ghi gì); (c) trong một transaction: tạo `artifact` (version = version lớn nhất cùng dự án + path, cộng 1; checksum sha256), tạo Question, ghi `summary`/`pr_url` vào `agent_run`, audit `run.complete`; (d) task `complete` → `awaiting_review` |
| 6. Lỗi ở bước 5 | Runner ghi log rồi báo `fail(failed)`, queue retry. Run vẫn giữ `success` cùng token và chi phí đã dùng |

**Branch không có commit nào** (task chỉ ra tài liệu dưới dạng artifact): GitHub từ chối mở PR. API bỏ qua bước PR (`prUrl: null`) và vẫn hoàn tất.

**Khoá object trên Garage:** `projects/<projectId>/runs/<runId>/artifacts/<path>`. Dòng `artifact` lưu `path` (`path_or_uri`) và `run_id`, nên tính lại được khoá này. Không cần migration mới.

## API mới
| Method | Path | Role | Ghi chú |
|---|---|---|---|
| POST | `/runs/:id/artifacts` | runner | Trả `{uploads:[{path,url,contentType}]}`. Lỗi: 409 nếu run đã đóng hoặc task không `running`; 400 nếu path, đuôi hoặc dung lượng sai; 503 nếu chưa có S3. Ghi audit `run.artifact_upload` |
| POST | `/runs/:id/complete` | runner | Trả `{runId, taskStatus, prUrl, prCreated, artifacts:[{id,path,type,version,checksum}], questionIds}`. Lỗi: 409 nếu run chưa đóng với `success`, đã hoàn tất, task không `running` hoặc dự án chưa có repo; 422 nếu thiếu artifact; 502 nếu GitHub lỗi; 503 nếu chưa có GitHub App hoặc S3 |

## Việc PM làm tay
1. **Kiểm quyền GitHub App:** `Pull requests: Read and write` (GH-02, mục quyền). Thiếu quyền này thì API trả 502 khi mở PR.
2. **Smoke với Claude thật** (DoD: có PR thật). Lệnh giống RUN-03:
   ```bash
   GITHUB_APP_ID=<id> GITHUB_APP_PRIVATE_KEY_PATH=~/keys/agentic-pm-bot.pem CLAUDE_CODE_OAUTH_TOKEN=<token> pnpm --filter @agentic-pm/runner smoke:claude -- --repo agentic-pm-sandbox
   ```
   Kết quả đúng (ngoài các dòng của RUN-03):
   - `PASS result.json: …`;
   - `PASS artifact smoke-report.md (report, … byte, sha256 …)`;
   - `PASS .agent/ không vào commit`;
   - `PASS mở PR #N: https://github.com/…`;
   - `PASS gọi lần hai (rework) dùng lại PR #N`;
   - `PASS đã đóng PR #N`;
   - `PASS đã xoá …`.

   Smoke không upload lên Garage vì máy PM không giữ khoá S3. Phần upload có test e2e (kho giả), và sẽ được kiểm lại trên Garage thật khi deploy runner (RUN-05).
3. **Chưa deploy runner** cho tới RUN-05, như RUN-03.
