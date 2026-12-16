# SKL-01 · Repo agentic-pm-skills

Skill của agent nằm trong repo riêng `agentic-pm-skills` (private, cùng org). Cấu trúc, quy tắc version và eval: xem `README.md` của repo đó.

## Luồng

| Bước | Ai | Việc |
|---|---|---|
| 1 | API, khi runner mở run (`POST /tasks/:id/runs`) | Tìm commit mới nhất đụng vào `skills/<tên>/` trên nhánh mặc định, đọc `version` trong `SKILL.md` tại commit đó. Ghi `skill_version` (tên, version, SHA), gắn `agent_run.skill_version_id`, audit `run.open` kèm `skill`. Trả `skill: {name, version, sha}` và `notes[]` trong ngữ cảnh |
| 2 | API, `POST /tasks/:id/repo-access` | Thêm `skills: {cloneUrl, token, expiresAt}`: token riêng, chỉ `contents:read` trên repo skills |
| 3 | Runner | Ghi `notes` vào log run. Fetch đúng SHA vào repo tạm trong `.git/`, chép `skills/<tên>/` sang `.claude/skills/<tên>/`, dọn repo tạm. `.claude/skills/` nằm trong `.git/info/exclude` nên không vào commit |
| 4 | Runner → Claude | Executor đọc `.claude/skills/<tên>/SKILL.md` làm lớp 2 của prompt |

**DoD:** mỗi run ghim SHA lúc mở và có bản sao riêng, nên merge skill mới không ảnh hưởng run đang chạy (test `skills.e2e.test.ts`, `run-job.test.ts`).

## Các trường hợp

| Tình huống | Kết quả |
|---|---|
| Chưa đặt `SKILLS_REPO` | Như trước SKL-01: `skill = null`, không token skills |
| Repo skills chưa có `skills/<tên>/` hoặc `SKILL.md` | Run vẫn chạy theo mô tả task, log ghi "Repo skills chưa có skill …" |
| `SKILL.md` sai frontmatter | Run chạy không skill, log ghi lỗi (CI repo skills đáng lẽ đã chặn) |
| Nội dung đổi mà không tăng version | Ghim SHA mới, cập nhật `skill_version.git_sha`, log ghi cảnh báo |
| GitHub lỗi khi ghim | `POST /tasks/:id/runs` trả 502, runner fail → task retry theo RUN-01 |
| Repo dự án đã track `.claude/skills/<tên>` | Giữ bản của dự án, log ghi rõ |

## PM làm tay (một lần)

1. **GitHub App có quyền vào repo skills.** GitHub → org Settings → GitHub Apps → app của hệ thống → Configure → *Repository access*. Nếu là "Only select repositories" thì thêm `agentic-pm-skills`. Quyền `Contents: Read` App đã có từ GH-02.
2. **Biến môi trường pm-api (production):** Coolify → pm-api → Environment Variables → thêm `SKILLS_REPO=agentic-pm-skills` (chỉ tên repo, không kèm org) → Redeploy. Không cần đặt cho preview.
3. **Runner:** không cần đổi gì (egress đã cho `github.com`). Sau khi merge: `sudo bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh update`.

## Kiểm tra sau deploy

Chạy một task có skill đã có trong repo skills (từ SKL-02: `req-clarify`). Log run phải có dòng `đã nạp skill <tên> <version> (<sha7>)`. Trong psql:

```sql
SELECT r.started_at, s.skill_name, s.version, left(s.git_sha, 7) AS sha
FROM agent_run r LEFT JOIN skill_version s ON s.id = r.skill_version_id
ORDER BY r.started_at DESC LIMIT 5;
```
