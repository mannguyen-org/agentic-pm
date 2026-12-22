import { describe, expect, it } from 'vitest';
import { createPullRequests } from './pulls.js';
import { GitHubAppError, type FetchLike, type RepoTokenProvider } from './token.js';

interface Call {
  method: string;
  url: string;
  auth: string;
  body: unknown;
}

const tokens: RepoTokenProvider & { asked: unknown[] } = {
  asked: [],
  getRepoToken(repo, permissions) {
    this.asked.push({ repo, permissions });
    return Promise.resolve({
      token: 'ghs_pr_token',
      expiresAt: new Date(),
      repo,
      permissions: { ...permissions, metadata: 'read' },
    });
  },
};

function fakeGitHub(o: { existing?: boolean; createStatus?: number } = {}) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const u = String(url);
    calls.push({ method, url: u, auth: headers.get('authorization') ?? '', body });
    if (method === 'GET' && u.includes('/repos/acme/app/pulls?')) {
      return Response.json(
        o.existing ? [{ html_url: 'https://github.com/acme/app/pull/7', number: 7 }] : [],
      );
    }
    if (method === 'PATCH' && u.endsWith('/repos/acme/app/pulls/7')) {
      return Response.json({ html_url: 'https://github.com/acme/app/pull/7', number: 7 });
    }
    if (method === 'GET' && u.endsWith('/repos/acme/app')) {
      return Response.json({ default_branch: 'develop' });
    }
    if (method === 'POST' && u.endsWith('/repos/acme/app/pulls')) {
      if (o.createStatus) {
        return Response.json(
          { message: 'Validation Failed ghs_pr_token' },
          { status: o.createStatus },
        );
      }
      return Response.json(
        { html_url: 'https://github.com/acme/app/pull/8', number: 8 },
        { status: 201 },
      );
    }
    return Response.json({ message: 'Not Found' }, { status: 404 });
  };
  return { fetch, calls };
}

const input = { repo: 'app', head: 'agent/t1', title: '[ba] PRD', body: 'Tóm tắt' };

describe('createPullRequests.ensure', () => {
  it('chưa có PR → mở PR vào nhánh mặc định của repo', async () => {
    const gh = fakeGitHub();
    const prs = createPullRequests({ tokens, owner: 'acme', fetch: gh.fetch });
    const r = await prs.ensure(input);
    expect(r).toEqual({ url: 'https://github.com/acme/app/pull/8', number: 8, created: true });
    expect(tokens.asked.at(-1)).toEqual({
      repo: 'app',
      permissions: { contents: 'read', pull_requests: 'write' },
    });
    expect(gh.calls[0]?.url).toContain('head=acme%3Aagent%2Ft1');
    expect(gh.calls[0]?.url).toContain('state=open');
    const create = gh.calls.find((c) => c.method === 'POST');
    expect(create?.body).toEqual({
      title: '[ba] PRD',
      head: 'agent/t1',
      base: 'develop',
      body: 'Tóm tắt',
    });
    expect(gh.calls.every((c) => c.auth === 'Bearer ghs_pr_token')).toBe(true);
  });

  it('rework: PR đang mở → cập nhật mô tả, không tạo PR mới', async () => {
    const gh = fakeGitHub({ existing: true });
    const prs = createPullRequests({ tokens, owner: 'acme', fetch: gh.fetch });
    const r = await prs.ensure(input);
    expect(r).toEqual({ url: 'https://github.com/acme/app/pull/7', number: 7, created: false });
    expect(gh.calls.map((c) => c.method)).toEqual(['GET', 'PATCH']);
    expect(gh.calls[1]?.body).toEqual({ body: 'Tóm tắt' });
  });

  it('GitHub lỗi → GitHubAppError, đã che token', async () => {
    const gh = fakeGitHub({ createStatus: 422 });
    const prs = createPullRequests({ tokens, owner: 'acme', fetch: gh.fetch });
    const err = await prs.ensure(input).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitHubAppError);
    expect((err as GitHubAppError).status).toBe(422);
    expect((err as Error).message).not.toContain('ghs_pr_token');
    expect((err as Error).message).toContain('<redacted>');
  });

  it('tên repo không hợp lệ → từ chối trước khi gọi GitHub', async () => {
    const gh = fakeGitHub();
    const prs = createPullRequests({ tokens, owner: 'acme', fetch: gh.fetch });
    await expect(prs.ensure({ ...input, repo: '../x' })).rejects.toThrow();
    expect(gh.calls).toHaveLength(0);
  });
});

describe('createPullRequests.files (UI-05: diff PR cho màn duyệt)', () => {
  function filesGitHub(pages: unknown[][], status = 200) {
    const calls: string[] = [];
    const fetch: FetchLike = async (url, init) => {
      calls.push(`${init?.method ?? 'GET'} ${String(url)}`);
      if (status !== 200) return Response.json({ message: 'nope ghs_pr_token' }, { status });
      const page = Number(new URL(String(url)).searchParams.get('page') ?? '1');
      return Response.json(pages[page - 1] ?? []);
    };
    return { fetch, calls };
  }
  const file = (n: number, patch?: string) => ({
    filename: `docs/f${n}.md`,
    status: 'modified',
    additions: 2,
    deletions: 1,
    ...(patch === undefined ? {} : { patch }),
  });

  it('đọc file + patch của PR bằng token chỉ đọc', async () => {
    tokens.asked.length = 0;
    const gh = filesGitHub([[file(1, '@@ -1 +1 @@\n-a\n+b'), file(2)]]);
    const prs = createPullRequests({ tokens, owner: 'acme', fetch: gh.fetch });
    const out = await prs.files({ repo: 'app', number: 7 });
    expect(out).toEqual({
      files: [
        {
          path: 'docs/f1.md',
          status: 'modified',
          additions: 2,
          deletions: 1,
          patch: '@@ -1 +1 @@\n-a\n+b',
        },
        { path: 'docs/f2.md', status: 'modified', additions: 2, deletions: 1, patch: null },
      ],
      truncated: false,
    });
    expect(tokens.asked).toEqual([
      { repo: 'app', permissions: { contents: 'read', pull_requests: 'read' } },
    ]);
    expect(gh.calls[0]).toBe(
      'GET https://api.github.com/repos/acme/app/pulls/7/files?per_page=100&page=1',
    );
  });

  it('nhiều trang: đọc tối đa 3 trang (300 file) rồi báo truncated', async () => {
    const full = Array.from({ length: 100 }, (_, i) => file(i));
    const gh = filesGitHub([full, full, full, [file(999)]]);
    const prs = createPullRequests({ tokens, owner: 'acme', fetch: gh.fetch });
    const out = await prs.files({ repo: 'app', number: 7 });
    expect(out.files).toHaveLength(300);
    expect(out.truncated).toBe(true);
    expect(gh.calls).toHaveLength(3);
  });

  it('GitHub lỗi → GitHubAppError, đã che token', async () => {
    const gh = filesGitHub([], 404);
    const prs = createPullRequests({ tokens, owner: 'acme', fetch: gh.fetch });
    const err = await prs.files({ repo: 'app', number: 7 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitHubAppError);
    expect((err as Error).message).not.toContain('ghs_pr_token');
  });
});
