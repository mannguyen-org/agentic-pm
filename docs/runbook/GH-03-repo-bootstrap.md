# GH-03 · Bootstrap repo dự án

Tạo dự án trên Console thì API tạo luôn repo GitHub **private** cho dự án, sinh từ repo template `project-template` của org.

## Luồng

| Bước | Ai | Việc |
|---|---|---|
| 1 | PM | `POST /projects` (mặc định `bootstrapRepo: true`) |
| 2 | API | Tạo dự án + phase + gate + task P0 (như API-03/05), rồi gọi bootstrap. GitHub lỗi **không** làm hỏng việc tạo dự án: phản hồi có `repoBootstrap.status = failed` + lỗi |
| 3 | API → GitHub | Token cấp installation (chỉ `administration: write`, `contents: read`) để `POST /repos/{org}/project-template/generate`, tên repo = code viết thường (`SHOP-ABC` → `shop-abc`) |
| 4 | API → GitHub | Token thu hẹp đúng repo mới: chờ nhánh mặc định sẵn sàng, tạo labels (`phase/P0..P7`, `gate/G1..G7`, `role/<agent>`, `agent`, `blocking`), ghi `.github/CODEOWNERS` = `* @<GITHUB_PM_LOGIN>`, đặt branch protection |
| 5 | API | Ghi `project.repo_url`, audit `project.repo_bootstrap` (repo, created, warnings). Lỗi thì audit `project.repo_bootstrap_failed` |
| 6 | PM (khi lỗi) | `POST /projects/:id/repo` để chạy lại. Gọi lại an toàn: repo đã sinh từ template thì nhận lại (`adopted`), dự án đã có `repo_url` thì trả `exists`, không gọi GitHub |

Branch protection của nhánh mặc định: bắt buộc qua PR, check `ci` xanh, 1 approve (của CODEOWNER nếu có), bỏ approve cũ khi có commit mới, cấm force-push và xoá nhánh.

## Các trường hợp

| Tình huống | Kết quả |
|---|---|
| Chưa đặt `GITHUB_TEMPLATE_REPO` hoặc chưa có GitHub App | Tạo dự án bình thường, `repoBootstrap.status = skipped` + lý do. `POST /projects/:id/repo` trả 503 |
| Org gói **Free** (repo private không có branch protection) | Repo vẫn tạo, `warnings` có "Không đặt được branch protection … (403)". CI vẫn chạy trên mọi PR; agent luôn làm trên `agent/*`, không push `main` |
| Repo cùng tên đã có nhưng **không** sinh từ template | 409 (endpoint) hoặc `failed` (lúc tạo dự án). Không đụng vào repo đó. Đổi code dự án hoặc xử lý repo cũ |
| GitHub chậm (generate chạy nền) | Chờ tối đa ~15 giây; quá thì lỗi 504 "chưa sẵn sàng", gọi lại endpoint |
| Không đặt `GITHUB_PM_LOGIN` | Không ghi CODEOWNERS, protection không đòi code owner |

## Repo template `project-template`

Nội dung: `README.md`, `CLAUDE.md` (quy ước cho agent), `docs/{requirements,design,plan,adr}/`, `.github/workflows/ci.yml` (job `ci`: tự nhận Node/pnpm, Python, hoặc chưa có code thì kiểm cấu trúc docs), `Dockerfile` mẫu non-root, `.github/pull_request_template.md`, `.github/CODEOWNERS` (API ghi đè), `.gitignore` (bỏ `.agent/`), `.env.example`, `.editorconfig`.

Đổi tên job `ci` trong template thì phải đổi `REQUIRED_CHECK` trong `packages/shared/src/repo-bootstrap.ts`.

## PM làm tay (một lần)

1. **Quyền GitHub App:** `Administration: Read and write` (đã làm 16/12, đã Accept trên installation). Repository access: *All repositories* để App vào được repo mới.
2. **Repo template:** tạo repo private `project-template` trong org, push nội dung, rồi Settings → General → tick **Template repository**.
3. **Biến môi trường pm-api (production):** Coolify → pm-api → Environment Variables:
   - `GITHUB_TEMPLATE_REPO=project-template` (chỉ tên repo)
   - `GITHUB_PM_LOGIN=<username GitHub của PM>` (không có `@`)

   Rồi Redeploy. Không đặt cho preview.

## Smoke sau deploy

```bash
API=https://<domain API>
# đăng nhập như các runbook trước, lấy $ACCESS
curl -s -X POST "$API/projects" -H "Authorization: Bearer $ACCESS" -H 'content-type: application/json' \
  -d '{"code":"GH03-SMOKE","name":"Smoke GH-03"}' | jq '{id, repoUrl, repoBootstrap}'
```

Kỳ vọng: `repoUrl = https://github.com/<org>/gh03-smoke`, `repoBootstrap.status = created`, `warnings` có dòng 403 nếu org còn gói Free. Mở repo kiểm: đủ file template, labels, `.github/CODEOWNERS` có `* @<login>`.

Dọn: GitHub → repo `gh03-smoke` → Settings → Delete repository. Dự án smoke: `PATCH /projects/:id` `{"status":"done"}` (API không có xoá dự án).
