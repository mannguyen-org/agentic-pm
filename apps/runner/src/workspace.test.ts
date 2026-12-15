import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createWorkspace, removeWorkspace } from './workspace.js';

const roots: string[] = [];
const root = () => {
  const r = mkdtempSync(join(tmpdir(), 'apm-ws-'));
  roots.push(r);
  return r;
};
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

describe('workspace /workspaces/<run>', () => {
  it('tạo thư mục riêng theo jobId (làm sạch ký tự lạ), xoá sạch sau khi chạy', async () => {
    const r = root();
    const dir = await createWorkspace(r, 'task-1/../../etc 1700000000');
    expect(dir).toBe(join(r, 'task-1-..-..-etc-1700000000'));
    writeFileSync(join(dir, 'f.txt'), 'x');
    await removeWorkspace(r, dir);
    expect(existsSync(dir)).toBe(false);
  });

  it('không xoá ngoài thư mục gốc; jobId trùng → lỗi (không chạy chồng)', async () => {
    const r = root();
    await expect(removeWorkspace(r, tmpdir())).rejects.toThrow(/ngoài/);
    await expect(removeWorkspace(r, r)).rejects.toThrow(/ngoài/);
    await createWorkspace(r, 'j1');
    await expect(createWorkspace(r, 'j1')).rejects.toThrow();
    await expect(createWorkspace(r, '')).rejects.toThrow();
  });
});
