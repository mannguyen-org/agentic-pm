import { describe, expect, it } from 'vitest';
import { ApiError, createApiClient } from './api-client.js';

const TASK = '01900000-0000-7000-8000-00000000000a';

function fakeFetch(status: number, body: unknown) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fn = (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
  return { fn, calls };
}

describe('api-client', () => {
  it('transition: POST /tasks/:id/transitions kèm Bearer token, trả status', async () => {
    const f = fakeFetch(200, { id: TASK });
    const api = createApiClient({ apiUrl: 'http://api/', token: 'tok', fetch: f.fn });
    await expect(api.transition(TASK, { event: 'start' })).resolves.toEqual({
      ok: true,
      status: 200,
    });
    expect(f.calls[0]?.url).toBe(`http://api/tasks/${TASK}/transitions`);
    expect(f.calls[0]?.init?.method).toBe('POST');
    expect(new Headers(f.calls[0]?.init?.headers).get('authorization')).toBe('Bearer tok');
    expect(f.calls[0]?.init?.body).toBe(JSON.stringify({ event: 'start' }));

    const conflict = createApiClient({
      apiUrl: 'http://api',
      token: 'tok',
      fetch: fakeFetch(409, {}).fn,
    });
    await expect(conflict.transition(TASK, { event: 'start' })).resolves.toEqual({
      ok: false,
      status: 409,
    });
  });

  it('repoAccess: kiểm dữ liệu trả về; lỗi HTTP → ApiError không lộ token', async () => {
    const access = {
      cloneUrl: 'https://github.com/o/r.git',
      token: 'ghs_x',
      expiresAt: '2026-12-27T09:00:00.000Z',
      branch: `agent/${TASK}`,
    };
    const ok = createApiClient({
      apiUrl: 'http://api',
      token: 'tok',
      fetch: fakeFetch(200, access).fn,
    });
    await expect(ok.repoAccess(TASK)).resolves.toEqual(access);

    const bad = createApiClient({
      apiUrl: 'http://api',
      token: 'tok',
      fetch: fakeFetch(409, { error: { message: 'Dự án chưa có repo' } }).fn,
    });
    const err = await bad.repoAccess(TASK).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(409);
    expect(String(err)).toContain('Dự án chưa có repo');
    expect(String(err)).not.toContain('tok');

    const garbage = createApiClient({
      apiUrl: 'http://api',
      token: 'tok',
      fetch: fakeFetch(200, { token: '' }).fn,
    });
    await expect(garbage.repoAccess(TASK)).rejects.toThrow();
  });

  it('lỗi không có JSON → thông điệp lấy statusText', async () => {
    const api = createApiClient({
      apiUrl: 'http://api',
      token: 'tok',
      fetch: () =>
        Promise.resolve(new Response('bad gateway', { status: 502, statusText: 'Bad Gateway' })),
    });
    await expect(api.repoAccess(TASK)).rejects.toThrow('repo-access 502: Bad Gateway');
  });

  it('mặc định dùng fetch toàn cục', async () => {
    const orig = globalThis.fetch;
    globalThis.fetch = () => Promise.resolve(new Response(null, { status: 204 }));
    try {
      const api = createApiClient({ apiUrl: 'http://api', token: 'tok' });
      await expect(api.transition(TASK, { event: 'start' })).resolves.toEqual({
        ok: true,
        status: 204,
      });
    } finally {
      globalThis.fetch = orig;
    }
  });
});
