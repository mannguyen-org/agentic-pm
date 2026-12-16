import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RunInputs } from '@agentic-pm/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prepareRepo, runGit } from './git.js';
import { syncInputs } from './inputs.js';
import { createRemote } from './test/git-fixture.js';

const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).forEach((f) => f());
  vi.unstubAllGlobals();
});

const BRANCH = 'agent/01900000-0000-7000-8000-00000000000a';
const PDF = Buffer.from('%PDF-1.4 yêu cầu');
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

async function repo() {
  const r = createRemote();
  cleanups.push(r.cleanup);
  const d = mkdtempSync(join(tmpdir(), 'apm-inputs-'));
  cleanups.push(() => rmSync(d, { recursive: true, force: true }));
  const dir = join(d, 'repo');
  await prepareRepo({ cloneUrl: r.url, token: 'x', dir, branch: BRANCH });
  return dir;
}

const INPUTS: RunInputs = {
  requirementFiles: [
    {
      id: '01900000-0000-7000-8000-0000000000f1',
      filename: 'Yêu cầu.pdf',
      path: 'yeu-cau.pdf',
      contentType: 'application/pdf',
      size: PDF.length,
      sha256: sha(PDF),
      url: 'https://s3.test/b/key?X-Amz-Signature=secret-sig',
    },
  ],
  questions: [
    {
      id: '01900000-0000-7000-8000-0000000000f2',
      text: 'Cổng thanh toán?',
      blocking: true,
      status: 'sent',
      answer: null,
    },
  ],
};

function fakeFetch(body: Buffer, status = 200) {
  const calls: string[] = [];
  const fetch = (url: string) => {
    calls.push(url);
    return Promise.resolve(new Response(status === 200 ? body : 'denied', { status }));
  };
  return { fetch, calls };
}

describe('syncInputs (SKL-02): đặt file yêu cầu + Q&A vào repo trước khi agent chạy', () => {
  it('tải file vào docs/requirements/original/, ghi qa.md, runner tự commit', async () => {
    const dir = await repo();
    const f = fakeFetch(PDF);
    const r = await syncInputs({ dir, inputs: INPUTS, fetch: f.fetch });
    expect(r).toEqual({ files: 1, questions: 1, committed: true });
    expect(f.calls).toEqual([INPUTS.requirementFiles[0]?.url]);
    expect(readFileSync(join(dir, 'docs/requirements/original/yeu-cau.pdf'))).toEqual(PDF);
    expect(readFileSync(join(dir, 'docs/requirements/qa.md'), 'utf8')).toContain(
      '**Cổng thanh toán?**',
    );
    expect(await runGit(['status', '--porcelain'], { cwd: dir })).toBe('');
    expect(await runGit(['log', '-1', '--format=%s'], { cwd: dir })).toMatch(
      /^chore\(inputs\): đồng bộ yêu cầu và Q&A/,
    );
  });

  it('chỉ có file, chưa có câu hỏi → không ghi qa.md; mặc định dùng fetch toàn cục', async () => {
    const dir = await repo();
    const f = fakeFetch(PDF);
    vi.stubGlobal('fetch', f.fetch);
    const r = await syncInputs({ dir, inputs: { ...INPUTS, questions: [] } });
    expect(r).toEqual({ files: 1, questions: 0, committed: true });
    expect(f.calls).toHaveLength(1);
    expect(existsSync(join(dir, 'docs/requirements/qa.md'))).toBe(false);
  });

  it('lần sau không đổi gì → không commit thêm', async () => {
    const dir = await repo();
    await syncInputs({ dir, inputs: INPUTS, fetch: fakeFetch(PDF).fetch });
    const before = await runGit(['rev-parse', 'HEAD'], { cwd: dir });
    const r = await syncInputs({ dir, inputs: INPUTS, fetch: fakeFetch(PDF).fetch });
    expect(r.committed).toBe(false);
    expect(await runGit(['rev-parse', 'HEAD'], { cwd: dir })).toBe(before);
  });

  it('không có file và câu hỏi → không tạo gì', async () => {
    const dir = await repo();
    const r = await syncInputs({
      dir,
      inputs: { requirementFiles: [], questions: [] },
      fetch: fakeFetch(PDF).fetch,
    });
    expect(r).toEqual({ files: 0, questions: 0, committed: false });
    expect(existsSync(join(dir, 'docs/requirements'))).toBe(false);
  });

  it('sha256 không khớp → lỗi nêu tên file, không ghi, không commit', async () => {
    const dir = await repo();
    const head = await runGit(['rev-parse', 'HEAD'], { cwd: dir });
    await expect(
      syncInputs({ dir, inputs: INPUTS, fetch: fakeFetch(Buffer.from('khác')).fetch }),
    ).rejects.toThrow(/Yêu cầu\.pdf.*sha256/);
    expect(existsSync(join(dir, 'docs/requirements/original/yeu-cau.pdf'))).toBe(false);
    expect(await runGit(['rev-parse', 'HEAD'], { cwd: dir })).toBe(head);
  });

  it('tải lỗi (403) → lỗi có status, không lộ chữ ký trong URL', async () => {
    const dir = await repo();
    const err = await syncInputs({ dir, inputs: INPUTS, fetch: fakeFetch(PDF, 403).fetch }).catch(
      (e: unknown) => e as Error,
    );
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/403/);
    expect((err as Error).message).not.toContain('secret-sig');
  });
});
