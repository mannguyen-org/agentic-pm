import { z } from 'zod';

const schema = z.url({ protocol: /^https?$/ }).transform((u) => u.replace(/\/+$/, ''));

/** Tên miền preview của Coolify: pm-pr-<số PR>.<domain>. */
const PREVIEW_HOST = /^[a-z0-9-]*-pr-(\d+)\./i;

/**
 * URL công khai của API mà trình duyệt gọi (UI-01, phương án 1a).
 * Đọc lúc chạy (không nhúng lúc build) để một image dùng được cho preview và production.
 * Ở Coolify: biến API_PUBLIC_URL của app pm-console, ví dụ https://api-pm.<domain>.
 * Preview: https://api-pm-pr-{pr}.<domain>, `{pr}` lấy từ tên miền console đang mở
 * (pm-pr-37.<domain> → 37), để mỗi PR gọi đúng API preview của nó.
 */
export function apiBaseUrl(env: Record<string, string | undefined>, host?: string | null): string {
  let raw =
    env.API_PUBLIC_URL ?? (env.NODE_ENV === 'production' ? undefined : 'http://localhost:3001');
  if (raw?.includes('{pr}')) {
    const pr = host ? PREVIEW_HOST.exec(host)?.[1] : undefined;
    if (!pr) throw new Error('API_PUBLIC_URL có {pr} nhưng tên miền không có số PR');
    raw = raw.replace('{pr}', pr);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new Error('API_PUBLIC_URL thiếu hoặc không phải URL http(s)');
  return parsed.data;
}
