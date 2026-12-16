import { describe, expect, it } from 'vitest';
import { createRepoBootstrapper, RepoConflictError } from './bootstrap.js';
import {
  type FetchLike,
  GitHubAppError,
  type OrgTokenProvider,
  type RepoTokenProvider,
} from './token.js';

const LABELS = [
  { name: 'agent', color: '5319e7', description: 'Agent làm' },
  { name: 'blocking', color: 'b60205', description: 'Chặn tiến độ' },
];

const CODEOWNERS = '# Sinh bởi Agentic PM (GH-03). PM duyệt mọi thay đổi.\n* @pm-login\n';

interface Call {
  method: string;
  path: string;
  auth: string;
  body: unknown;
}

/** Token giả: ghi lại ai xin gì. */
function fakeTokens() {
  const asked: unknown[] = [];
  const t: RepoTokenProvider & OrgTokenProvider & { asked: unknown[] } = {
    asked,
    getRepoToken(repo, permissions, opts) {
      asked.push({ kind: 'repo', repo, permissions, privileged: opts?.privileged ?? false });
      return Promise.resolve({ token: 'ghs_repo', expiresAt: new Date(), repo, permissions });
    },
    getOrgToken(permissions, opts) {
      asked.push({ kind: 'org', permissions, privileged: opts.privileged });
      return Promise.resolve({ token: 'ghs_org', expiresAt: new Date() });
    },
  };
  return t;
}

interface GhOpts {
  /** Repo đã tồn tại trước: sinh từ template nào (null = không phải template). */
  existing?: { template: string | null };
  /** Số lần GET branch trả 404 trước khi repo sẵn sàng (generate chạy nền). */
  notReadyTimes?: number;
  protectionStatus?: number;
  generateStatus?: number;
  /** Label đã có sẵn → POST 422. */
  existingLabels?: string[];
  codeowners?: string | null;
}

function fakeGitHub(o: GhOpts = {}) {
  const calls: Call[] = [];
  let exists = !!o.existing;
  let notReady = o.notReadyTimes ?? 0;
  let codeowners = o.codeowners ?? null;
  const fetch: FetchLike = async (url, init) => {
    const u = new URL(String(url));
    const method = init?.method ?? 'GET';
    const h = new Headers(init?.headers);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const path = u.pathname + u.search;
    calls.push({ method, path, auth: h.get('authorization') ?? '', body });
    const nf = () => Response.json({ message: 'Not Found' }, { status: 404 });

    if (method === 'GET' && path === '/repos/acme/shop-abc') {
      if (!exists) return nf();
      return Response.json({
        full_name: 'acme/shop-abc',
        default_branch: 'main',
        template_repository:
          o.existing?.template === null
            ? null
            : { full_name: o.existing?.template ?? 'acme/project-template' },
      });
    }
    if (method === 'POST' && path === '/repos/acme/project-template/generate') {
      if (o.generateStatus) {
        return Response.json({ message: 'boom ghs_org' }, { status: o.generateStatus });
      }
      exists = true;
      return Response.json({ full_name: 'acme/shop-abc', default_branch: 'main' }, { status: 201 });
    }
    if (method === 'GET' && path === '/repos/acme/shop-abc/branches/main') {
      if (notReady > 0) {
        notReady -= 1;
        return nf();
      }
      return Response.json({ name: 'main' });
    }
    if (method === 'POST' && path === '/repos/acme/shop-abc/labels') {
      const name = (body as { name: string }).name;
      if (o.existingLabels?.includes(name)) {
        return Response.json({ message: 'Validation Failed' }, { status: 422 });
      }
      return Response.json(body, { status: 201 });
    }
    if (method === 'PATCH' && path.startsWith('/repos/acme/shop-abc/labels/')) {
      return Response.json(body);
    }
    if (path.startsWith('/repos/acme/shop-abc/contents/.github/CODEOWNERS')) {
      if (method === 'GET') {
        if (codeowners === null) return nf();
        return Response.json({
          sha: 'abc123',
          content: Buffer.from(codeowners).toString('base64'),
        });
      }
      if (method === 'PUT') {
        codeowners = Buffer.from((body as { content: string }).content, 'base64').toString();
        return Response.json({ content: {} }, { status: 200 });
      }
    }
    if (method === 'PUT' && path === '/repos/acme/shop-abc/branches/main/protection') {
      if (o.protectionStatus) {
        return Response.json(
          {
            message: 'Upgrade to GitHub Pro or make this repository public to enable this feature.',
          },
          { status: o.protectionStatus },
        );
      }
      return Response.json({});
    }
    return nf();
  };
  return { fetch, calls, codeownersNow: () => codeowners };
}

const make = (gh: ReturnType<typeof fakeGitHub>, tokens = fakeTokens()) => ({
  tokens,
  b: createRepoBootstrapper({
    tokens,
    owner: 'acme',
    templateRepo: 'project-template',
    fetch: gh.fetch,
    sleep: () => Promise.resolve(),
  }),
});

const input = {
  name: 'shop-abc',
  description: 'SHOP-ABC · Cửa hàng ABC',
  codeowners: CODEOWNERS,
  labels: LABELS,
  requiredCheck: 'ci',
};

describe('createRepoBootstrapper (GH-03)', () => {
  it('chưa có repo → generate từ template (private), chờ sẵn sàng, labels, CODEOWNERS, protection', async () => {
    const gh = fakeGitHub({ notReadyTimes: 2 });
    const { b, tokens } = make(gh);
    const r = await b.bootstrap(input);

    expect(r).toEqual({
      repoUrl: 'https://github.com/acme/shop-abc',
      created: true,
      defaultBranch: 'main',
      warnings: [],
    });
    const gen = gh.calls.find((c) => c.path.endsWith('/generate'));
    expect(gen).toMatchObject({
      method: 'POST',
      auth: 'Bearer ghs_org',
      body: {
        owner: 'acme',
        name: 'shop-abc',
        description: 'SHOP-ABC · Cửa hàng ABC',
        private: true,
        include_all_branches: false,
      },
    });
    expect(gh.calls.filter((c) => c.path.endsWith('/branches/main'))).toHaveLength(3);
    expect(gh.calls.filter((c) => c.path.endsWith('/labels')).map((c) => c.body)).toEqual(LABELS);
    expect(gh.codeownersNow()).toBe(CODEOWNERS);
    const prot = gh.calls.find((c) => c.path.endsWith('/protection'));
    expect(prot?.body).toEqual({
      required_status_checks: { strict: true, checks: [{ context: 'ci' }] },
      enforce_admins: false,
      required_pull_request_reviews: {
        required_approving_review_count: 1,
        require_code_owner_reviews: true,
        dismiss_stale_reviews: true,
      },
      restrictions: null,
      allow_force_pushes: false,
      allow_deletions: false,
      required_linear_history: false,
    });
    // CODEOWNERS ghi trước protection (sau protection thì commit thẳng vào main bị chặn)
    const idxCo = gh.calls.findIndex((c) => c.method === 'PUT' && c.path.includes('CODEOWNERS'));
    expect(idxCo).toBeLessThan(gh.calls.indexOf(prot as Call));
    // Token: org token chỉ cho bước chưa có repo; còn lại token thu hẹp đúng repo mới
    expect(tokens.asked).toEqual([
      { kind: 'org', permissions: { administration: 'write', contents: 'read' }, privileged: true },
      {
        kind: 'repo',
        repo: 'shop-abc',
        permissions: { administration: 'write', contents: 'write', pull_requests: 'write' },
        privileged: true,
      },
    ]);
    const afterGenerate = gh.calls.slice(gh.calls.indexOf(gen as Call) + 1);
    expect(afterGenerate.every((c) => c.auth === 'Bearer ghs_repo')).toBe(true);
  });

  it('gói Free: protection 403 → cảnh báo, không lỗi', async () => {
    const gh = fakeGitHub({ protectionStatus: 403 });
    const r = await make(gh).b.bootstrap(input);
    expect(r.created).toBe(true);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toMatch(/branch protection/i);
    expect(r.warnings[0]).toMatch(/Free|Pro|public/);
  });

  it('repo đã sinh từ template (lần trước lỗi giữa chừng) → nhận lại, không generate lần nữa', async () => {
    const gh = fakeGitHub({
      existing: { template: 'acme/project-template' },
      existingLabels: ['agent'],
    });
    const r = await make(gh).b.bootstrap(input);
    expect(r.created).toBe(false);
    expect(gh.calls.some((c) => c.path.endsWith('/generate'))).toBe(false);
    // label có sẵn → PATCH cập nhật màu/mô tả
    const patch = gh.calls.find((c) => c.method === 'PATCH');
    expect(patch).toMatchObject({
      path: '/repos/acme/shop-abc/labels/agent',
      body: { color: '5319e7', description: 'Agent làm' },
    });
  });

  it('CODEOWNERS đã đúng → không commit; khác → cập nhật kèm sha', async () => {
    const same = fakeGitHub({ codeowners: CODEOWNERS });
    await make(same).b.bootstrap(input);
    expect(same.calls.some((c) => c.method === 'PUT' && c.path.includes('CODEOWNERS'))).toBe(false);

    const diff = fakeGitHub({ codeowners: '* @someone\n' });
    await make(diff).b.bootstrap(input);
    const put = diff.calls.find((c) => c.method === 'PUT' && c.path.includes('CODEOWNERS'));
    expect(put?.body).toMatchObject({ sha: 'abc123', branch: 'main' });
  });

  it('codeowners null → bỏ CODEOWNERS, protection không đòi code owner', async () => {
    const gh = fakeGitHub();
    await make(gh).b.bootstrap({ ...input, codeowners: null });
    expect(gh.calls.some((c) => c.path.includes('CODEOWNERS'))).toBe(false);
    const prot = gh.calls.find((c) => c.path.endsWith('/protection'));
    expect(prot?.body).toMatchObject({
      required_pull_request_reviews: { require_code_owner_reviews: false },
    });
  });

  it('repo trùng tên nhưng không sinh từ template → RepoConflictError, không đụng vào repo', async () => {
    const gh = fakeGitHub({ existing: { template: null } });
    await expect(make(gh).b.bootstrap(input)).rejects.toBeInstanceOf(RepoConflictError);
    expect(gh.calls.filter((c) => c.method !== 'GET')).toHaveLength(0);
  });

  it('repo không sẵn sàng sau số lần chờ → lỗi rõ ràng', async () => {
    const gh = fakeGitHub({ notReadyTimes: 100 });
    await expect(make(gh).b.bootstrap(input)).rejects.toThrow(/chưa sẵn sàng/);
  });

  it('GitHub lỗi → GitHubAppError có status, không lộ token', async () => {
    const gh = fakeGitHub({ generateStatus: 422 });
    const err = await make(gh)
      .b.bootstrap(input)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitHubAppError);
    expect((err as GitHubAppError).status).toBe(422);
    expect((err as Error).message).not.toContain('ghs_org');
  });

  it('tên repo sai → từ chối trước khi gọi GitHub', async () => {
    const gh = fakeGitHub();
    const { b } = make(gh);
    await expect(b.bootstrap({ ...input, name: '../x' })).rejects.toThrow();
    expect(gh.calls).toHaveLength(0);
  });
});
