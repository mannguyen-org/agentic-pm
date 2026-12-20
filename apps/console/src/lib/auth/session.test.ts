import { describe, expect, it, vi } from 'vitest';
import { AuthSession, type Fetcher } from './session';

const BASE = 'https://api.test';

function json(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** Fetch giả: mỗi lời gọi lấy câu trả lời kế tiếp theo đúng thứ tự. */
function scripted(...replies: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fn: Fetcher = (url, init) => {
    calls.push({ url, init });
    const r = replies.shift();
    if (!r) throw new Error(`không có câu trả lời cho ${url}`);
    return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
  };
  return { fn, calls };
}

const TOKEN = { accessToken: 'acc-1', expiresIn: 900 };
const CREDS = { email: 'pm@example.com', password: 'pw', totp: '123456' };

describe('AuthSession.login', () => {
  it('gửi một request duy nhất kèm cookie và giữ access token trong bộ nhớ', async () => {
    const { fn, calls } = scripted(json(200, TOKEN));
    const s = new AuthSession({ baseUrl: BASE, fetch: fn });

    await expect(s.login(CREDS)).resolves.toEqual({ ok: true });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${BASE}/auth/login`);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.credentials).toBe('include');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual(CREDS);
    expect(s.accessToken).toBe('acc-1');
  });

  it.each([
    [401, 'invalid'],
    [429, 'throttled'],
    [400, 'invalid'],
    [500, 'server'],
  ] as const)('HTTP %i → lý do %s, không giữ token', async (status, reason) => {
    const { fn } = scripted(json(status, { message: 'x' }));
    const s = new AuthSession({ baseUrl: BASE, fetch: fn });
    await expect(s.login(CREDS)).resolves.toEqual({ ok: false, reason });
    expect(s.accessToken).toBeNull();
  });

  it('lỗi mạng → lý do network', async () => {
    const { fn } = scripted(new TypeError('Failed to fetch'));
    const s = new AuthSession({ baseUrl: BASE, fetch: fn });
    await expect(s.login(CREDS)).resolves.toEqual({ ok: false, reason: 'network' });
  });

  it('body sai dạng → lý do server', async () => {
    const { fn } = scripted(json(200, { token: 'x' }));
    const s = new AuthSession({ baseUrl: BASE, fetch: fn });
    await expect(s.login(CREDS)).resolves.toEqual({ ok: false, reason: 'server' });
  });
});

describe('AuthSession hạn token', () => {
  it('coi token hết hạn sớm 30 giây để tránh gửi token sắp chết', async () => {
    let now = 1_000_000;
    const { fn } = scripted(json(200, TOKEN));
    const s = new AuthSession({ baseUrl: BASE, fetch: fn, now: () => now });
    await s.login(CREDS);

    now += (900 - 31) * 1000;
    expect(s.accessToken).toBe('acc-1');
    now += 2000;
    expect(s.accessToken).toBeNull();
  });
});

describe('AuthSession.refresh', () => {
  it('đổi cookie lấy token mới', async () => {
    const { fn, calls } = scripted(json(200, { accessToken: 'acc-2', expiresIn: 900 }));
    const s = new AuthSession({ baseUrl: BASE, fetch: fn });

    await expect(s.refresh()).resolves.toBe(true);
    expect(calls[0]?.url).toBe(`${BASE}/auth/refresh`);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.credentials).toBe('include');
    expect(s.accessToken).toBe('acc-2');
  });

  it('nhiều lời gọi cùng lúc chỉ tạo một request refresh', async () => {
    const { fn, calls } = scripted(json(200, { accessToken: 'acc-2', expiresIn: 900 }));
    const s = new AuthSession({ baseUrl: BASE, fetch: fn });

    const results = await Promise.all([s.refresh(), s.refresh(), s.refresh()]);

    expect(results).toEqual([true, true, true]);
    expect(calls).toHaveLength(1);
  });

  it('refresh hỏng → xoá phiên và trả false; lần sau gọi lại được', async () => {
    const { fn, calls } = scripted(json(401), json(200, TOKEN));
    const s = new AuthSession({ baseUrl: BASE, fetch: fn });

    await expect(s.refresh()).resolves.toBe(false);
    expect(s.accessToken).toBeNull();
    await expect(s.refresh()).resolves.toBe(true);
    expect(calls).toHaveLength(2);
  });

  it('lỗi mạng khi refresh → false', async () => {
    const { fn } = scripted(new TypeError('Failed to fetch'));
    const s = new AuthSession({ baseUrl: BASE, fetch: fn });
    await expect(s.refresh()).resolves.toBe(false);
  });
});

describe('AuthSession.ensure', () => {
  it('token còn hạn → không gọi mạng', async () => {
    const { fn, calls } = scripted(json(200, TOKEN));
    const s = new AuthSession({ baseUrl: BASE, fetch: fn });
    await s.login(CREDS);
    await expect(s.ensure()).resolves.toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('chưa có token (vừa tải lại trang) → refresh bằng cookie', async () => {
    const { fn, calls } = scripted(json(200, TOKEN));
    const s = new AuthSession({ baseUrl: BASE, fetch: fn });
    await expect(s.ensure()).resolves.toBe(true);
    expect(calls[0]?.url).toBe(`${BASE}/auth/refresh`);
  });
});

describe('AuthSession.request', () => {
  it('gắn Bearer và cookie, giữ header của người gọi', async () => {
    const { fn, calls } = scripted(json(200, TOKEN), json(200, { id: 'u1' }));
    const s = new AuthSession({ baseUrl: BASE, fetch: fn });
    await s.login(CREDS);

    const res = await s.request('/auth/me', { headers: { accept: 'application/json' } });

    expect(res.status).toBe(200);
    const h = new Headers(calls[1]?.init?.headers);
    expect(calls[1]?.url).toBe(`${BASE}/auth/me`);
    expect(h.get('authorization')).toBe('Bearer acc-1');
    expect(h.get('accept')).toBe('application/json');
    expect(calls[1]?.init?.credentials).toBe('include');
  });

  it('chưa có token → refresh trước rồi mới gọi', async () => {
    const { fn, calls } = scripted(json(200, TOKEN), json(200, {}));
    const s = new AuthSession({ baseUrl: BASE, fetch: fn });
    await s.request('/projects');
    expect(calls.map((c) => c.url)).toEqual([`${BASE}/auth/refresh`, `${BASE}/projects`]);
  });

  it('gặp 401 → refresh một lần rồi gửi lại với token mới', async () => {
    const { fn, calls } = scripted(
      json(200, TOKEN),
      json(401),
      json(200, { accessToken: 'acc-2', expiresIn: 900 }),
      json(200, { ok: 1 }),
    );
    const s = new AuthSession({ baseUrl: BASE, fetch: fn });
    await s.login(CREDS);

    const res = await s.request('/projects');

    expect(res.status).toBe(200);
    expect(new Headers(calls[3]?.init?.headers).get('authorization')).toBe('Bearer acc-2');
  });

  it('refresh cũng hỏng → báo hết phiên và trả 401, không lặp vô hạn', async () => {
    const onExpired = vi.fn();
    const { fn, calls } = scripted(json(200, TOKEN), json(401), json(401));
    const s = new AuthSession({ baseUrl: BASE, fetch: fn, onExpired });
    await s.login(CREDS);

    const res = await s.request('/projects');

    expect(res.status).toBe(401);
    expect(calls).toHaveLength(3);
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(s.accessToken).toBeNull();
  });

  it('không có phiên nào → báo hết phiên, không gọi endpoint', async () => {
    const onExpired = vi.fn();
    const { fn, calls } = scripted(json(401));
    const s = new AuthSession({ baseUrl: BASE, fetch: fn, onExpired });

    const res = await s.request('/projects');

    expect(res.status).toBe(401);
    expect(calls).toHaveLength(1);
    expect(onExpired).toHaveBeenCalledTimes(1);
  });

  it('nhiều request cùng gặp 401 chỉ refresh một lần', async () => {
    const replies: Record<string, Response[]> = {
      '/auth/login': [json(200, TOKEN)],
      '/auth/refresh': [json(200, { accessToken: 'acc-2', expiresIn: 900 })],
      '/a': [json(401), json(200)],
      '/b': [json(401), json(200)],
    };
    const calls: string[] = [];
    const fn: Fetcher = (url) => {
      const path = url.slice(BASE.length);
      calls.push(path);
      const r = replies[path]?.shift();
      return r ? Promise.resolve(r) : Promise.reject(new Error(path));
    };
    const s = new AuthSession({ baseUrl: BASE, fetch: fn });
    await s.login(CREDS);

    const [a, b] = await Promise.all([s.request('/a'), s.request('/b')]);

    expect([a.status, b.status]).toEqual([200, 200]);
    expect(calls.filter((c) => c === '/auth/refresh')).toHaveLength(1);
  });
});

describe('AuthSession.logout', () => {
  it('gọi /auth/logout kèm cookie rồi xoá token', async () => {
    const { fn, calls } = scripted(json(200, TOKEN), new Response(null, { status: 204 }));
    const s = new AuthSession({ baseUrl: BASE, fetch: fn });
    await s.login(CREDS);

    await s.logout();

    expect(calls[1]?.url).toBe(`${BASE}/auth/logout`);
    expect(calls[1]?.init?.credentials).toBe('include');
    expect(s.accessToken).toBeNull();
  });

  it('mạng lỗi vẫn xoá token phía client', async () => {
    const { fn } = scripted(json(200, TOKEN), new TypeError('offline'));
    const s = new AuthSession({ baseUrl: BASE, fetch: fn });
    await s.login(CREDS);
    await s.logout();
    expect(s.accessToken).toBeNull();
  });
});

describe('AuthSession.subscribe', () => {
  it('báo cho người nghe khi trạng thái đăng nhập đổi', async () => {
    const { fn } = scripted(json(200, TOKEN), new Response(null, { status: 204 }));
    const s = new AuthSession({ baseUrl: BASE, fetch: fn });
    const seen: boolean[] = [];
    const off = s.subscribe(() => seen.push(s.accessToken !== null));

    await s.login(CREDS);
    await s.logout();
    off();

    expect(seen).toEqual([true, false]);
  });
});
