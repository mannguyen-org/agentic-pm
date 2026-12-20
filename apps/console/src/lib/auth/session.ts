import { z } from 'zod';

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export type LoginInput = { email: string; password: string; totp: string };
export type LoginFailure = 'invalid' | 'throttled' | 'server' | 'network';
export type LoginOutcome = { ok: true } | { ok: false; reason: LoginFailure };

export type AuthSessionOptions = {
  /** Gốc URL của API, ví dụ https://api.example.com (không có / cuối). */
  baseUrl: string;
  fetch: Fetcher;
  now?: () => number;
  /** Gọi khi phiên hết hạn và không làm mới được: Console chuyển về /login. */
  onExpired?: () => void;
};

const tokenSchema = z.object({
  accessToken: z.string().min(1),
  expiresIn: z.number().int().positive(),
});

/** Coi token hết hạn sớm hơn chừng này để không gửi token sắp chết. */
const EXPIRY_SKEW_MS = 30_000;

/**
 * Phiên đăng nhập của PM trong trình duyệt (UI-01).
 * - Access token chỉ nằm trong bộ nhớ, không vào localStorage.
 * - Refresh token là cookie httpOnly do API đặt; mọi lời gọi đều `credentials: 'include'`.
 * - Nhiều request cùng cần làm mới thì chỉ một request /auth/refresh chạy.
 */
export class AuthSession {
  private readonly baseUrl: string;
  private readonly fetcher: Fetcher;
  private readonly now: () => number;
  private readonly onExpired: (() => void) | undefined;
  private token: { value: string; expiresAt: number } | null = null;
  private inflight: Promise<boolean> | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(opts: AuthSessionOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.fetcher = opts.fetch;
    this.now = opts.now ?? Date.now;
    this.onExpired = opts.onExpired;
  }

  get accessToken(): string | null {
    if (!this.token) return null;
    return this.now() < this.token.expiresAt - EXPIRY_SKEW_MS ? this.token.value : null;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  async login(input: LoginInput): Promise<LoginOutcome> {
    let res: Response;
    try {
      res = await this.post('/auth/login', JSON.stringify(input));
    } catch {
      return { ok: false, reason: 'network' };
    }
    if (res.status === 429) return { ok: false, reason: 'throttled' };
    if (res.status === 400 || res.status === 401) return { ok: false, reason: 'invalid' };
    if (!res.ok) return { ok: false, reason: 'server' };
    return (await this.accept(res)) ? { ok: true } : { ok: false, reason: 'server' };
  }

  refresh(): Promise<boolean> {
    this.inflight ??= this.doRefresh().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  async ensure(): Promise<boolean> {
    return this.accessToken !== null || this.refresh();
  }

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    if (!(await this.ensure())) return this.expired();
    const res = await this.send(path, init);
    if (res.status !== 401) return res;
    if (!(await this.refresh())) return this.expired();
    const retry = await this.send(path, init);
    return retry.status === 401 ? this.expired() : retry;
  }

  async logout(): Promise<void> {
    try {
      await this.post('/auth/logout');
    } catch {
      // Mất mạng vẫn xoá phiên phía client; cookie hết hạn sau 12 giờ.
    }
    this.setToken(null);
  }

  private async doRefresh(): Promise<boolean> {
    try {
      const res = await this.post('/auth/refresh');
      if (res.ok && (await this.accept(res))) return true;
    } catch {
      // rơi xuống xoá phiên
    }
    this.setToken(null);
    return false;
  }

  private async accept(res: Response): Promise<boolean> {
    const parsed = tokenSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) {
      this.setToken(null);
      return false;
    }
    this.setToken({
      value: parsed.data.accessToken,
      expiresAt: this.now() + parsed.data.expiresIn * 1000,
    });
    return true;
  }

  private send(path: string, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers);
    const t = this.accessToken;
    if (t) headers.set('authorization', `Bearer ${t}`);
    return this.fetcher(this.baseUrl + path, { ...init, headers, credentials: 'include' });
  }

  private post(path: string, body?: string): Promise<Response> {
    const init: RequestInit = { method: 'POST', credentials: 'include' };
    if (body !== undefined) {
      init.body = body;
      init.headers = { 'content-type': 'application/json' };
    }
    return this.fetcher(this.baseUrl + path, init);
  }

  private expired(): Response {
    this.setToken(null);
    this.onExpired?.();
    return new Response(null, { status: 401 });
  }

  private setToken(t: { value: string; expiresAt: number } | null): void {
    const was = this.token !== null;
    this.token = t;
    if (was !== (t !== null) || t !== null) this.listeners.forEach((fn) => fn());
  }
}
