import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { Client } from 'pg';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * Chặn reset nhầm DB thật: chỉ cho host local hoặc tên DB kết thúc bằng `_test`.
 * Thông báo lỗi chỉ nêu host/DB, không in user/mật khẩu.
 */
export function assertSafeResetUrl(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Từ chối reset: DATABASE_URL không hợp lệ');
  }
  const db = parsed.pathname.replace(/^\//, '');
  if (LOCAL_HOSTS.has(parsed.hostname) || db.endsWith('_test')) return;
  throw new Error(
    `Từ chối reset: host "${parsed.hostname}", DB "${db}" không phải local hoặc *_test`,
  );
}

/**
 * Xoá sạch schema `public` rồi chạy lại toàn bộ migration (dùng cho test và dev).
 * Không dùng `prisma migrate reset`: tự làm để có chốt chặn assertSafeResetUrl ở cùng chỗ.
 */
export async function resetDatabase(url: string): Promise<void> {
  assertSafeResetUrl(url);
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('CREATE SCHEMA public');
  } finally {
    await client.end();
  }
  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd: resolve(__dirname, '../..'),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });
}
