# INF-02 · Checklist GitHub (PM làm tay)

Org: `mannguyen-org` · Repo: `agentic-pm`

## 1. Bắt buộc 2FA cho org
- [ ] GitHub → `mannguyen-org` → **Settings** → **Authentication security**
- [ ] Tick **Require two-factor authentication for everyone in the mannguyen-org organization** → **Save**
- [ ] Kiểm tra: **People** → lọc `2FA: Disabled` → danh sách rỗng

## 2. Branch protection `main` — TẠM HOÃN (quyết định PM 11/12/2026, phương án c)
GitHub Free không cho bật branch protection/ruleset trên repo private (API trả 403 "Upgrade to GitHub Pro").

Trong lúc chờ:
- Quy ước: **không push thẳng vào `main`**, mọi thay đổi đi qua PR và PM merge.
- Rủi ro mở: có thể push nhầm vào `main`. Xem lại ở INF-03 (khi CI có job bắt buộc) hoặc khi nâng gói Team.

Khi nâng gói Team: **Settings → Rules → Rulesets → New branch ruleset**
- [ ] Target: `main` · Enforcement: Active
- [ ] Restrict deletions, Block force pushes
- [ ] Require a pull request before merging (1 approval)
- [ ] Require status checks to pass → chọn job CI của INF-03

## 3. Hook commitlint ở máy local
Sau `pnpm i`, husky tự cài hook `commit-msg`. Message sai Conventional Commits sẽ bị chặn:
```bash
git commit -m "sửa linh tinh"      # ✖ bị chặn
git commit -m "feat(api): API-04 task state machine"   # ✔
```
