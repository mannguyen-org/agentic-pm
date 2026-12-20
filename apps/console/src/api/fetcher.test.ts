import { afterEach, describe, expect, it } from 'vitest';
import { AuthSession, type Fetcher } from '@/lib/auth/session';
import { ApiError, apiFetch, setApiSession } from './fetcher';

const BASE = 'https://api.test';
const TOKEN = { accessToken: 'acc', expiresIn: 900 };

function json(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function sessionWith(...replies: Response[]): { s: AuthSession; urls: string[] } {
  const urls: string[] = [];
  const fn: Fetcher = (url) => {
    urls.push(url);
    const r = replies.shift();
    return r ? Promise.resolve(r) : Promise.reject(new Error(url));
  };
  return { s: new AuthSession({ baseUrl: BASE, fetch: fn }), urls };
}

afterEach(() => setApiSession(null));

describe('apiFetch (mutator của orval)', () => {
  it('chưa gắn phiên → báo lỗi rõ ràng', async () => {
    await expect(apiFetch('/auth/me', { method: 'GET' })).rejects.toThrow(/phiên/);
  });

  it('gọi qua AuthSession và trả body JSON có type', async () => {
    const { s, urls } = sessionWith(json(200, TOKEN), json(200, { id: 'u1', role: 'pm' }));
    setApiSession(s);

    const me = await apiFetch<{ id: string; role: string }>('/auth/me', { method: 'GET' });

    expect(me).toEqual({ id: 'u1', role: 'pm' });
    expect(urls).toEqual([`${BASE}/auth/refresh`, `${BASE}/auth/me`]);
  });

  it('204 không có body → undefined', async () => {
    const { s } = sessionWith(json(200, TOKEN), new Response(null, { status: 204 }));
    setApiSession(s);
    await expect(apiFetch('/x', { method: 'DELETE' })).resolves.toBeUndefined();
  });

  it('HTTP lỗi → ném ApiError kèm status và body', async () => {
    const { s } = sessionWith(json(200, TOKEN), json(403, { message: 'Không đủ quyền' }));
    setApiSession(s);

    const err = await apiFetch('/projects', { method: 'POST' }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 403, body: { message: 'Không đủ quyền' } });
  });

  it('body không phải JSON → giữ dạng chữ', async () => {
    const { s } = sessionWith(
      json(200, TOKEN),
      new Response('Bad gateway', { status: 502, headers: { 'content-type': 'text/plain' } }),
    );
    setApiSession(s);
    await expect(apiFetch('/x', { method: 'GET' })).rejects.toMatchObject({
      status: 502,
      body: 'Bad gateway',
    });
  });
});
