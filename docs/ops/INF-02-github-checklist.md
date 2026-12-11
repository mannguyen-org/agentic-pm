# INF-02 · Checklist GitHub (PM làm tay)

Org: `mannguyen-org` · Repo: `agentic-pm`

## 1. Bắt buộc 2FA cho org
- [ ] GitHub → `mannguyen-org` → **Settings** → **Authentication security**
- [ ] Tick **Require two-factor authentication for everyone in the mannguyen-org organization** → **Save**
- [ ] Kiểm tra: **People** → lọc `2FA: Disabled` → danh sách rỗng

## 2. Chuyển repo sang public (quyết định PM 11/12/2026, phương án b)
Lý do: GitHub Free không cho bật branch protection/ruleset trên repo private.

Trước khi chuyển:
- [x] Rà lịch sử git (11/12): không có token, key, `.env`. Có IP + domain VPS trong runbook INF-01 → đã thay bằng `<VPS_IP>` / `<COOLIFY_DOMAIN>` (lịch sử cũ vẫn còn, PM chấp nhận)
- [ ] Trên VPS: `PermitRootLogin prohibit-password` (hoặc `no`) và `PasswordAuthentication no` trong `/etc/ssh/sshd_config`. Kiểm tra: `sudo sshd -T | grep -E 'permitrootlogin|passwordauthentication'`
- [ ] Xác nhận tài liệu (design, runbook, ADR) được phép công khai

Chuyển: **Settings → General → Danger Zone → Change repository visibility → Make public**

## 3. Branch protection `main`
**Settings → Rules → Rulesets → New branch ruleset**
- [ ] Target: `main` · Enforcement: Active
- [ ] Restrict deletions, Block force pushes
- [ ] Require a pull request before merging
- [ ] Require status checks to pass → chọn job CI của INF-03 (bật sau khi INF-03 merge)
- [ ] Bật **Secret scanning** + **Push protection** (miễn phí với repo public)

## 4. Hook commitlint ở máy local
Sau `pnpm i`, husky tự cài hook `commit-msg`. Message sai Conventional Commits sẽ bị chặn:
```bash
git commit -m "sửa linh tinh"      # ✖ bị chặn
git commit -m "feat(api): API-04 task state machine"   # ✔
```
