import { mkdir, readdir, rm, statfs } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';

/** RUN-05 (4a): runner tự kiểm đĩa của /workspaces trước mỗi job. */
export interface DiskUsage {
  usedPct: number;
  freeBytes: number;
  totalBytes: number;
}

export interface DiskLimits {
  warnPct: number;
  refusePct: number;
}

type StatFs = (path: string) => Promise<{
  bsize: number;
  blocks: number;
  bfree: number;
  bavail: number;
}>;

/** % đã dùng như `df`: used / (used + avail), phần dành cho root không tính là còn trống. */
export async function diskUsage(path: string, stat: StatFs = statfs): Promise<DiskUsage> {
  const s = await stat(path);
  const used = s.blocks - s.bfree;
  const denom = used + s.bavail;
  return {
    usedPct: denom > 0 ? (used / denom) * 100 : 0,
    freeBytes: s.bavail * s.bsize,
    totalBytes: s.blocks * s.bsize,
  };
}

export function diskVerdict(usedPct: number, limits: DiskLimits): 'ok' | 'warn' | 'refuse' {
  if (usedPct >= limits.refusePct) return 'refuse';
  if (usedPct >= limits.warnPct) return 'warn';
  return 'ok';
}

/**
 * Lúc khởi động: xoá workspace sót lại (runner chết giữa job). Chỉ một runner dùng thư mục này
 * (1 replica, RUN-05), nên mọi thứ bên trong đều là rác.
 */
export async function cleanWorkspaces(root: string): Promise<string[]> {
  if (!isAbsolute(root) || resolve(root) === '/') {
    throw new Error(`Không dọn thư mục ${root}`);
  }
  await mkdir(root, { recursive: true });
  const names = await readdir(root);
  for (const n of names) await rm(join(root, n), { recursive: true, force: true });
  return names;
}
