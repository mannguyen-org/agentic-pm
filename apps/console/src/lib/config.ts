import { z } from 'zod';

const schema = z.url({ protocol: /^https?$/ }).transform((u) => u.replace(/\/+$/, ''));

/**
 * URL công khai của API mà trình duyệt gọi (UI-01, phương án 1a).
 * Đọc lúc chạy (không nhúng lúc build) để một image dùng được cho preview và production.
 * Ở Coolify: biến API_PUBLIC_URL của app pm-console, ví dụ https://api-pm.<domain>.
 */
export function apiBaseUrl(env: Record<string, string | undefined>): string {
  const raw =
    env.API_PUBLIC_URL ?? (env.NODE_ENV === 'production' ? undefined : 'http://localhost:3001');
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new Error('API_PUBLIC_URL thiếu hoặc không phải URL http(s)');
  return parsed.data;
}
