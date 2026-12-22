import type { AuthSession } from '@/lib/auth/session';

/** Lỗi HTTP từ API: TanStack Query nhận ở `error`. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`API trả HTTP ${status}`);
    this.name = 'ApiError';
  }
}

let session: AuthSession | null = null;

/** AuthProvider gắn phiên khi Console khởi động. */
export function setApiSession(s: AuthSession | null): void {
  session = s;
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return undefined;
  if (!(res.headers.get('content-type') ?? '').includes('json')) return text;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/**
 * Mutator của orval: mọi client sinh từ openapi.json đi qua đây (UI-01).
 * Gắn Bearer, tự làm mới token khi 401 (AuthSession), ném ApiError khi HTTP lỗi.
 */
export async function apiFetch<T>(url: string, init: RequestInit): Promise<T> {
  if (!session) throw new Error('Chưa gắn phiên đăng nhập cho client API');
  const res = await session.request(url, init);
  const body = await readBody(res);
  if (!res.ok) throw new ApiError(res.status, body);
  return body as T;
}

/** Gọi API trả luồng (SSE, UI-06): có Bearer và tự làm mới token như apiFetch, trả nguyên Response. */
export function apiStream(url: string, init: RequestInit): Promise<Response> {
  if (!session) return Promise.reject(new Error('Chưa gắn phiên đăng nhập cho client API'));
  return session.request(url, init);
}
