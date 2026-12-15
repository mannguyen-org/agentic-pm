import { mkdir, rm } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';

/** Thư mục riêng cho một lần chạy: <root>/<jobId đã làm sạch>. Trùng thì lỗi (không chạy chồng). */
export async function createWorkspace(root: string, jobId: string): Promise<string> {
  const name = jobId.replace(/[^\w.-]+/g, '-');
  if (!name) throw new Error('jobId rỗng');
  const dir = join(root, name);
  await mkdir(root, { recursive: true });
  await mkdir(dir); // không recursive: đã tồn tại → EEXIST
  return dir;
}

/** Xoá workspace; chặn mọi đường dẫn không nằm hẳn trong root. */
export async function removeWorkspace(root: string, dir: string): Promise<void> {
  const rel = relative(resolve(root), resolve(dir));
  if (!rel || rel.startsWith('..') || rel.includes(`..${sep}`) || resolve(dir) === resolve(root)) {
    throw new Error(`Không xoá thư mục ngoài workspace: ${dir}`);
  }
  await rm(dir, { recursive: true, force: true });
}
