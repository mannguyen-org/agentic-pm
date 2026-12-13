# GH-02 · GitHub App `agentic-pm-bot`

Quyền chuẩn: `infra/github/agentic-pm-bot.manifest.json` · Code: `packages/github-app` · Smoke: `pnpm --filter @agentic-pm/github-app smoke`

> Repo là public. Không dán App ID kèm private key, webhook secret hay token vào repo, issue, PR hoặc chat.

| Bước | Ai | Trạng thái |
|---|---|---|
| 1. Tạo repo test `agentic-pm-sandbox` | PM | ✅ 13/12/2026 |
| 2. Tạo GitHub App | PM | ✅ 13/12/2026 |
| 3. Cài App vào org (All repositories) | PM | ✅ 13/12/2026 |
| 4. Lưu secret vào Coolify | PM | ✅ 13/12/2026: 4 biến ở env production, Claude kiểm tra định dạng |
| 5. Chạy smoke (DoD) | PM | ✅ 13/12/2026: 4 PASS, 0 FAIL |

## 1. Repo test
- [ ] github.com/organizations/mannguyen-org/repositories/new
  - Name: `agentic-pm-sandbox` · **Private** · tick **Add a README file** → **Create repository**

## 2. Tạo GitHub App
GitHub → `mannguyen-org` → **Settings → Developer settings → GitHub Apps → New GitHub App**

| Mục | Giá trị |
|---|---|
| GitHub App name | `agentic-pm-bot` (nếu trùng tên toàn cầu: `agentic-pm-bot-mannguyen`) |
| Homepage URL | `https://github.com/mannguyen-org/agentic-pm` |
| Callback URL, Setup URL | để trống |
| Expire user authorization tokens | bỏ tick (App không dùng user token) |
| Request user authorization (OAuth) during installation | bỏ tick |
| Webhook → **Active** | **bỏ tick** (bật ở GH-04 khi có `https://api-pm.<domain>/webhooks/git`) |

**Repository permissions** (còn lại để *No access*):

| Quyền | Mức |
|---|---|
| Actions | Read-only |
| Administration | Read and write |
| Checks | Read-only |
| Contents | Read and write |
| Metadata | Read-only (bắt buộc) |
| Pull requests | Read and write |

**Organization permissions / Account permissions:** để trống hết.
**Where can this GitHub App be installed?** → **Only on this account** → **Create GitHub App**

Sau khi tạo:
- [ ] Ghi **App ID** (đầu trang *General*)
- [ ] Cuộn xuống **Private keys → Generate a private key** → file `.pem` tải về. Chuyển vào `~/keys/agentic-pm-bot.pem`, `chmod 600`. Lưu thêm 1 bản vào password manager
- [ ] Tạo webhook secret (dùng ở GH-04), lưu vào password manager:
```bash
openssl rand -hex 32
```

## 3. Cài App
- [ ] Trang App → **Install App** → `mannguyen-org` → **All repositories** → **Install**

All repositories là bắt buộc để Orchestrator tạo repo dự án khách (GH-03). An toàn nhờ quy tắc ở mục "Quy tắc dùng token".

## 4. Lưu secret vào Coolify
Coolify → Project `agentic-pm` → env `production` → **Environment Variables** (cùng chỗ với `ANTHROPIC_API_KEY`):

| Key | Giá trị |
|---|---|
| `GITHUB_APP_ID` | App ID |
| `GITHUB_APP_PRIVATE_KEY_B64` | Kết quả của lệnh bên dưới (PEM mã hoá base64, một dòng) |
| `GITHUB_WEBHOOK_SECRET` | Secret ở bước 2 |
| `GITHUB_ORG` | `mannguyen-org` |

```bash
base64 -i ~/keys/agentic-pm-bot.pem | tr -d '\n' | pbcopy   # macOS: copy vào clipboard, dán vào Coolify
```

## 5. Smoke test (DoD)
Trên máy PM, trong thư mục repo `agentic-pm` (đã `pnpm i`). Node ≥ 25 không còn `corepack`: cài pnpm bằng `npm install -g pnpm@10.28.0`.
```bash
GITHUB_APP_ID=<app-id> GITHUB_APP_PRIVATE_KEY_PATH=~/keys/agentic-pm-bot.pem pnpm --filter @agentic-pm/github-app smoke -- --repo agentic-pm-sandbox
```
Kỳ vọng (không có dòng `FAIL`, script không in token):
```
PASS  installation token cho mannguyen-org/agentic-pm-sandbox (read), hết hạn sau ~60 phút
PASS  đọc repo: mannguyen-org/agentic-pm-sandbox · nhánh main · private
PASS  đọc README (… byte)
PASS  token read bị chặn ghi (403)
INFO  repo agentic-pm là public …
```

| Lỗi | Nguyên nhân |
|---|---|
| `GET /orgs/mannguyen-org/installation → 404` | App chưa được cài vào org (bước 3) |
| `→ 401` | App ID sai, hoặc key không phải của App này, hoặc đồng hồ máy lệch nhiều |
| `POST …/access_tokens → 422` | Repo không tồn tại, hoặc App đang cài *Only select repositories* mà không chọn repo này |
| `ghi … → HTTP 201` | Thu hẹp quyền không hiệu lực: báo Claude ngay, xoá file `gh-02-smoke.txt` trong repo |

## Quy tắc dùng token
- `getRepoToken(repo, permissions)` luôn thu hẹp về **1 repo** + quyền xin (`metadata: read` tự thêm).
- **Runner/agent**: chỉ `contents` và `pull_requests` (read/write), thêm `checks`, `actions` read. Không bao giờ `administration`.
- **Orchestrator**: `administration` chỉ khi gọi `{ privileged: true }` (tạo repo ở GH-03, chỉnh cài đặt repo).
- Token hết hạn sau 60 phút, cache và làm mới khi còn < 5 phút. Không log token, không ghi vào file trong workspace.

## Thu hồi khẩn cấp
- Lộ private key: trang App → **Private keys** → xoá key cũ, tạo key mới, cập nhật Coolify. Mọi token cũ hết hạn trong ≤ 60 phút.
- Tạm dừng toàn bộ: org **Settings → GitHub Apps → agentic-pm-bot → Suspend**.
