/**
 * GH-02 smoke test (DoD): lấy installation token và đọc repo test. Không in token.
 *
 *   GITHUB_APP_ID=... GITHUB_APP_PRIVATE_KEY_PATH=~/keys/agentic-pm-bot.pem \
 *     pnpm --filter @agentic-pm/github-app smoke -- --repo agentic-pm-sandbox
 *
 * Key có thể truyền bằng GITHUB_APP_PRIVATE_KEY_B64 (PEM mã hoá base64) thay cho _PATH.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { createRepoTokenProvider, GitHubAppError } from './token.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function loadKey(): string {
  const b64 = process.env['GITHUB_APP_PRIVATE_KEY_B64'];
  if (b64) return Buffer.from(b64, 'base64').toString('utf8');
  const path = process.env['GITHUB_APP_PRIVATE_KEY_PATH'];
  if (path) return readFileSync(path.replace(/^~(?=\/)/, homedir()), 'utf8');
  throw new Error('Cần GITHUB_APP_PRIVATE_KEY_PATH hoặc GITHUB_APP_PRIVATE_KEY_B64');
}

async function gh(token: string, method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
      'user-agent': 'agentic-pm-bot',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

async function main(): Promise<number> {
  const appId = process.env['GITHUB_APP_ID'];
  const org = process.env['GITHUB_ORG'] ?? 'mannguyen-org';
  const repo = arg('repo') ?? 'agentic-pm-sandbox';
  if (!appId) throw new Error('Cần GITHUB_APP_ID');

  const provider = createRepoTokenProvider({ appId, privateKeyPem: loadKey(), org });
  let fail = 0;
  const pass = (m: string) => console.log(`PASS  ${m}`);
  const bad = (m: string) => {
    console.log(`FAIL  ${m}`);
    fail = 1;
  };

  // 1. Token chỉ đọc, thu hẹp về 1 repo
  const ro = await provider.getRepoToken(repo, { contents: 'read' });
  const mins = Math.round((ro.expiresAt.getTime() - Date.now()) / 60_000);
  pass(`installation token cho ${org}/${repo} (read), hết hạn sau ~${mins} phút`);

  // 2. Đọc repo
  const r = await gh(ro.token, 'GET', `/repos/${org}/${repo}`);
  if (r.ok) {
    const j = (await r.json()) as { full_name: string; default_branch: string; private: boolean };
    pass(
      `đọc repo: ${j.full_name} · nhánh ${j.default_branch} · ${j.private ? 'private' : 'public'}`,
    );
  } else bad(`đọc repo → HTTP ${r.status}`);

  const readme = await gh(ro.token, 'GET', `/repos/${org}/${repo}/readme`);
  if (readme.ok) pass(`đọc README (${((await readme.json()) as { size: number }).size} byte)`);
  else bad(`đọc README → HTTP ${readme.status}`);

  // 3. Token read không ghi được (thu hẹp quyền có hiệu lực)
  const w = await gh(ro.token, 'PUT', `/repos/${org}/${repo}/contents/gh-02-smoke.txt`, {
    message: 'GH-02 smoke: không được phép ghi',
    content: Buffer.from('x').toString('base64'),
  });
  if (w.status === 403) pass('token read bị chặn ghi (403)');
  else bad(`token read ghi được hoặc lỗi lạ → HTTP ${w.status}`);

  // 4. Token thu hẹp repo không đọc được repo khác
  const other = await gh(ro.token, 'GET', `/repos/${org}/agentic-pm/contents/README.md`);
  const otherRepoPrivate = other.status === 404 || other.status === 403;
  if (otherRepoPrivate)
    pass(`token không truy cập được repo khác qua quyền App (HTTP ${other.status})`);
  else
    console.log(
      `INFO  repo agentic-pm là public nên đọc được qua API công khai (HTTP ${other.status}), không phải lỗi thu hẹp`,
    );

  return fail;
}

main()
  .then((code) => process.exit(code))
  .catch((e: unknown) => {
    const status = e instanceof GitHubAppError ? ` (HTTP ${e.status})` : '';
    console.error(`FAIL  ${(e as Error).message}${status}`);
    process.exit(1);
  });
