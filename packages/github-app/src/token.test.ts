import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createAppJwt, createRepoTokenProvider, GitHubAppError, type FetchLike } from './token.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
const NOW = Date.parse('2026-12-13T05:00:00Z');

interface Call {
  method: string;
  url: string;
  auth: string;
  body: unknown;
}

function fakeGitHub(opts: { expiresInMin?: number; tokenStatus?: number } = {}) {
  const calls: Call[] = [];
  let n = 0;
  const fetch: FetchLike = async (url, init) => {
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url: String(url), auth: headers.get('authorization') ?? '', body });
    if (String(url).endsWith('/orgs/acme/installation')) {
      return Response.json({ id: 42 });
    }
    if (String(url).endsWith('/app/installations/42/access_tokens')) {
      if (opts.tokenStatus) return Response.json({ message: 'nope' }, { status: opts.tokenStatus });
      n += 1;
      const exp = new Date(NOW + (opts.expiresInMin ?? 60) * 60_000).toISOString();
      return Response.json({ token: `ghs_fake_${n}`, expires_at: exp }, { status: 201 });
    }
    return Response.json({ message: 'Not Found' }, { status: 404 });
  };
  return { fetch, calls };
}

describe('createAppJwt', () => {
  it('ký RS256 hợp lệ, iss = appId, hiệu lực ≤ 10 phút, lùi iat 60s chống lệch giờ', () => {
    const jwt = createAppJwt({ appId: '123', privateKeyPem: PEM, nowMs: NOW });
    const [h = '', p = '', s = ''] = jwt.split('.');
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({
      alg: 'RS256',
      typ: 'JWT',
    });
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString());
    expect(payload.iss).toBe('123');
    expect(payload.iat).toBe(NOW / 1000 - 60);
    expect(payload.exp - payload.iat).toBeLessThanOrEqual(600);
    const ok = verify(
      'RSA-SHA256',
      Buffer.from(`${h}.${p}`),
      createPublicKey(publicKey.export({ type: 'spki', format: 'pem' })),
      Buffer.from(s, 'base64url'),
    );
    expect(ok).toBe(true);
  });
});

describe('createRepoTokenProvider', () => {
  let gh: ReturnType<typeof fakeGitHub>;
  beforeEach(() => {
    gh = fakeGitHub();
  });

  const make = (fetch: FetchLike, nowMs = () => NOW) =>
    createRepoTokenProvider({ appId: '123', privateKeyPem: PEM, org: 'acme', fetch, nowMs });

  it('tìm installation của org bằng JWT, rồi xin token thu hẹp đúng 1 repo + quyền yêu cầu', async () => {
    const t = await make(gh.fetch).getRepoToken('sandbox', { contents: 'read' });
    expect(t.token).toBe('ghs_fake_1');
    expect(gh.calls[0]).toMatchObject({
      method: 'GET',
      url: 'https://api.github.com/orgs/acme/installation',
    });
    expect(gh.calls[0]?.auth).toMatch(/^Bearer ey/);
    expect(gh.calls[1]).toMatchObject({
      method: 'POST',
      url: 'https://api.github.com/app/installations/42/access_tokens',
      body: { repositories: ['sandbox'], permissions: { contents: 'read', metadata: 'read' } },
    });
  });

  it('cache token theo repo + quyền; xin mới khi còn < 5 phút', async () => {
    let now = NOW;
    const p = make(gh.fetch, () => now);
    const a = await p.getRepoToken('sandbox', { contents: 'read' });
    const b = await p.getRepoToken('sandbox', { contents: 'read' });
    expect(b.token).toBe(a.token);
    const c = await p.getRepoToken('sandbox', { contents: 'write' });
    expect(c.token).not.toBe(a.token);
    now = NOW + 56 * 60_000; // token đầu hết hạn lúc +60', còn 4'
    const d = await p.getRepoToken('sandbox', { contents: 'read' });
    expect(d.token).not.toBe(a.token);
    const installLookups = gh.calls.filter((x) => x.url.endsWith('/installation'));
    expect(installLookups).toHaveLength(1);
  });

  it('cache không phụ thuộc thứ tự khai báo quyền', async () => {
    const p = make(gh.fetch);
    const a = await p.getRepoToken('sandbox', { contents: 'write', pull_requests: 'write' });
    const b = await p.getRepoToken('sandbox', { pull_requests: 'write', contents: 'write' });
    expect(b.token).toBe(a.token);
  });

  it('từ chối tên repo không hợp lệ (có owner, ký tự lạ, rỗng)', async () => {
    const p = make(gh.fetch);
    for (const bad of ['acme/sandbox', '../x', '', 'a b']) {
      await expect(p.getRepoToken(bad, { contents: 'read' })).rejects.toThrow();
    }
    expect(gh.calls).toHaveLength(0);
  });

  it('từ chối quyền không có trong danh sách cho phép', async () => {
    const p = make(gh.fetch);
    // @ts-expect-error: quyền ngoài whitelist
    await expect(p.getRepoToken('sandbox', { secrets: 'write' })).rejects.toThrow();
    // @ts-expect-error: checks chỉ được read
    await expect(p.getRepoToken('sandbox', { checks: 'write' })).rejects.toThrow();
  });

  it('administration chỉ cấp khi privileged = true (chỉ Orchestrator dùng)', async () => {
    const p = make(gh.fetch);
    await expect(p.getRepoToken('sandbox', { administration: 'write' })).rejects.toThrow(
      /privileged/,
    );
    const t = await p.getRepoToken('sandbox', { administration: 'write' }, { privileged: true });
    expect(t.token).toBeTruthy();
  });

  it('lỗi từ GitHub thành GitHubAppError có status, không lộ JWT', async () => {
    const p = make(fakeGitHub({ tokenStatus: 422 }).fetch);
    const err = await p.getRepoToken('sandbox', { contents: 'read' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitHubAppError);
    expect((err as GitHubAppError).status).toBe(422);
    expect(String((err as Error).message)).not.toMatch(/ey[A-Za-z0-9_-]{10,}/);
  });
});

describe('getOrgToken (GH-03): token cấp installation, chỉ cho Orchestrator', () => {
  it('không thu hẹp repo (repo đích chưa tồn tại), chỉ quyền xin + metadata', async () => {
    const gh = fakeGitHub();
    const p = createRepoTokenProvider({
      appId: '123',
      privateKeyPem: PEM,
      org: 'acme',
      fetch: gh.fetch,
      nowMs: () => NOW,
    });
    const t = await p.getOrgToken(
      { administration: 'write', contents: 'read' },
      { privileged: true },
    );
    expect(t.token).toBe('ghs_fake_1');
    expect(gh.calls[1]?.body).toEqual({
      permissions: { administration: 'write', contents: 'read', metadata: 'read' },
    });
  });

  it('thiếu privileged → từ chối, không gọi GitHub', async () => {
    const gh = fakeGitHub();
    const p = createRepoTokenProvider({
      appId: '1',
      privateKeyPem: PEM,
      org: 'acme',
      fetch: gh.fetch,
    });
    await expect(
      p.getOrgToken({ contents: 'read' }, { privileged: false as unknown as true }),
    ).rejects.toThrow(/privileged/);
    expect(gh.calls).toHaveLength(0);
  });
});
