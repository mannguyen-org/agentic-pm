import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanWorkspaces, diskUsage, diskVerdict } from './disk.js';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

describe('diskUsage', () => {
  it('tính % đã dùng như df: used / (used + avail)', async () => {
    const u = await diskUsage('/x', () =>
      Promise.resolve({ bsize: 4096, blocks: 1000, bfree: 300, bavail: 200 }),
    );
    // used = 700 khối, avail = 200 khối → 700 / 900
    expect(u.usedPct).toBeCloseTo(77.78, 1);
    expect(u.freeBytes).toBe(200 * 4096);
    expect(u.totalBytes).toBe(1000 * 4096);
  });

  it('đĩa rỗng (0 khối) → 0%', async () => {
    const u = await diskUsage('/x', () =>
      Promise.resolve({ bsize: 4096, blocks: 0, bfree: 0, bavail: 0 }),
    );
    expect(u.usedPct).toBe(0);
  });

  it('mặc định đọc statfs thật của thư mục', async () => {
    const u = await diskUsage(tmpdir());
    expect(u.usedPct).toBeGreaterThanOrEqual(0);
    expect(u.usedPct).toBeLessThanOrEqual(100);
    expect(u.totalBytes).toBeGreaterThan(0);
  });
});

describe('diskVerdict (4a): 80% cảnh báo, 90% từ chối job', () => {
  const limits = { warnPct: 80, refusePct: 90 };
  it.each([
    [0, 'ok'],
    [79.9, 'ok'],
    [80, 'warn'],
    [89.9, 'warn'],
    [90, 'refuse'],
    [100, 'refuse'],
  ])('%s%% → %s', (pct, verdict) => {
    expect(diskVerdict(pct, limits)).toBe(verdict);
  });
});

describe('cleanWorkspaces: dọn workspace sót lại khi runner khởi động', () => {
  it('xoá mọi thư mục/file con, giữ thư mục gốc, trả danh sách đã xoá', async () => {
    const root = mkdtempSync(join(tmpdir(), 'apm-clean-'));
    dirs.push(root);
    mkdirSync(join(root, 'job-1', 'a'), { recursive: true });
    writeFileSync(join(root, 'job-1', 'a', 'f'), 'x');
    mkdirSync(join(root, 'job-2'));
    writeFileSync(join(root, 'stray'), 'x');
    const removed = await cleanWorkspaces(root);
    expect(removed.sort()).toEqual(['job-1', 'job-2', 'stray']);
    expect(existsSync(root)).toBe(true);
    expect(readdirSync(root)).toEqual([]);
  });

  it('thư mục gốc chưa có → tạo, không lỗi', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'apm-clean-'));
    dirs.push(parent);
    const root = join(parent, 'workspaces');
    expect(await cleanWorkspaces(root)).toEqual([]);
    expect(existsSync(root)).toBe(true);
  });

  it('từ chối dọn "/" hoặc đường dẫn tương đối', async () => {
    await expect(cleanWorkspaces('/')).rejects.toThrow(/Không dọn/);
    await expect(cleanWorkspaces('workspaces')).rejects.toThrow(/Không dọn/);
  });
});
