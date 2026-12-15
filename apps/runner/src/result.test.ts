import { mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ARTIFACT_LIMITS } from '@agentic-pm/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { collectResult } from './result.js';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

/** Workspace có .agent/result.json và các artifact cho sẵn. */
function workspace(result: unknown, artifacts: Record<string, string | number> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'apm-result-'));
  dirs.push(dir);
  const art = join(dir, '.agent', 'artifacts');
  mkdirSync(art, { recursive: true });
  if (result !== undefined) {
    writeFileSync(
      join(dir, '.agent', 'result.json'),
      typeof result === 'string' ? result : JSON.stringify(result),
    );
  }
  for (const [p, body] of Object.entries(artifacts)) {
    const file = join(art, p);
    mkdirSync(join(file, '..'), { recursive: true });
    if (typeof body === 'number') {
      writeFileSync(file, '');
      truncateSync(file, body); // file thưa, không tốn đĩa
    } else writeFileSync(file, body);
  }
  return dir;
}

const ref = (path: string, type = 'doc') => ({ path, type });

describe('collectResult', () => {
  it('đọc result + artifact (path, type, size, file tuyệt đối)', async () => {
    const dir = workspace(
      { summary: 'ok', artifacts: [ref('docs/a.md'), ref('b.mmd', 'diagram')] },
      { 'docs/a.md': '# A', 'b.mmd': 'graph' },
    );
    const r = await collectResult(dir);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.result.summary).toBe('ok');
    expect(r.files).toEqual([
      { path: 'docs/a.md', type: 'doc', size: 3, file: join(dir, '.agent/artifacts/docs/a.md') },
      { path: 'b.mmd', type: 'diagram', size: 5, file: join(dir, '.agent/artifacts/b.mmd') },
    ]);
  });

  it('không có artifact → không cần thư mục artifacts', async () => {
    const dir = workspace({ summary: 'ok' });
    rmSync(join(dir, '.agent', 'artifacts'), { recursive: true });
    expect(await collectResult(dir)).toMatchObject({ ok: true, files: [] });
  });

  it.each([
    ['thiếu result.json', undefined, {}, /chưa ghi \.agent\/result\.json/],
    ['JSON hỏng', '{', {}, /JSON/],
    ['thiếu summary', { artifacts: [] }, {}, /summary/],
    ['artifact không có', { summary: 'x', artifacts: [ref('a.md')] }, {}, /Thiếu artifact a\.md/],
    ['artifact rỗng', { summary: 'x', artifacts: [ref('a.md')] }, { 'a.md': '' }, /rỗng/],
    [
      'artifact quá lớn',
      { summary: 'x', artifacts: [ref('a.md')] },
      { 'a.md': ARTIFACT_LIMITS.maxFileBytes + 1 },
      /vượt/,
    ],
    [
      'tổng quá lớn',
      { summary: 'x', artifacts: [1, 2, 3, 4, 5, 6].map((i) => ref(`f${i}.md`)) },
      Object.fromEntries([1, 2, 3, 4, 5, 6].map((i) => [`f${i}.md`, ARTIFACT_LIMITS.maxFileBytes])),
      /Tổng artifact/,
    ],
    [
      'artifact là thư mục',
      { summary: 'x', artifacts: [ref('d.md')] },
      { 'd.md/x.md': 'x' },
      /file thường/,
    ],
  ])('%s → lỗi rõ', async (_name, result, artifacts, error) => {
    const r = await collectResult(workspace(result, artifacts));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(error);
  });

  it('symlink trỏ ra ngoài workspace → từ chối (không đọc file hệ thống)', async () => {
    const dir = workspace({ summary: 'x', artifacts: [ref('leak.md'), ref('sub/x.md')] });
    symlinkSync('/etc/hostname', join(dir, '.agent', 'artifacts', 'leak.md'));
    const r = await collectResult(dir);
    expect(!r.ok && r.error).toMatch(/leak\.md không phải file thường/);

    // Thư mục con là symlink ra ngoài: file cuối là file thường nhưng nằm ngoài artifacts.
    const out = mkdtempSync(join(tmpdir(), 'apm-out-'));
    dirs.push(out);
    writeFileSync(join(out, 'x.md'), 'bí mật');
    const dir2 = workspace({ summary: 'x', artifacts: [ref('sub/x.md')] });
    symlinkSync(out, join(dir2, '.agent', 'artifacts', 'sub'));
    const r2 = await collectResult(dir2);
    expect(!r2.ok && r2.error).toMatch(/sub\/x\.md không phải file thường/);
  });

  it('khai artifact nhưng không có thư mục artifacts → lỗi rõ', async () => {
    const dir = workspace({ summary: 'x', artifacts: [ref('a.md')] });
    rmSync(join(dir, '.agent', 'artifacts'), { recursive: true });
    const r = await collectResult(dir);
    expect(!r.ok && r.error).toMatch(/Thiếu thư mục \.agent\/artifacts/);
  });

  it('lỗi hệ thống tệp khác (không phải thiếu file) → ném ra', async () => {
    // result.json là thư mục → EISDIR
    const a = workspace(undefined);
    mkdirSync(join(a, '.agent', 'result.json'));
    await expect(collectResult(a)).rejects.toThrow(/EISDIR/);

    // artifacts là symlink vòng → ELOOP
    const b = workspace({ summary: 'x', artifacts: [ref('a.md')] });
    rmSync(join(b, '.agent', 'artifacts'), { recursive: true });
    symlinkSync(join(b, '.agent', 'artifacts'), join(b, '.agent', 'artifacts'));
    await expect(collectResult(b)).rejects.toThrow(/ELOOP/);

    // đi xuyên qua một file → ENOTDIR
    const c = workspace({ summary: 'x', artifacts: [ref('a.md/b.md')] }, { 'a.md': 'x' });
    await expect(collectResult(c)).rejects.toThrow(/ENOTDIR/);
  });
});
