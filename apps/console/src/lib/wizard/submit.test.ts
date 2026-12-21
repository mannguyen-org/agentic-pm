import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/fetcher';
import {
  initialProgress,
  submitProject,
  uploadFiles,
  type SubmitDeps,
  type UploadItem,
} from './submit';

const items = (): UploadItem[] => [
  {
    id: 'f1',
    file: new File(['a'], 'a.pdf', { type: 'application/pdf' }),
    contentType: 'application/pdf',
  },
  { id: 'f2', file: new File(['bb'], 'b.md'), contentType: 'text/markdown' },
];

function deps(overrides: Partial<SubmitDeps> = {}) {
  const calls: string[] = [];
  const d: SubmitDeps = {
    createProject: vi.fn(async () => {
      calls.push('create');
      return {
        id: 'p1',
        code: 'X',
        repoBootstrap: { status: 'created', warnings: [], error: null },
      };
    }),
    createUpload: vi.fn(async (_p: string, body: { filename: string }) => {
      calls.push(`presign:${body.filename}`);
      return {
        file: { id: `rf-${body.filename}` },
        upload: { url: `https://s3.test/${body.filename}`, headers: { 'Content-Type': 'x' } },
      };
    }),
    putFile: vi.fn(async (url: string) => {
      calls.push(`put:${url.split('/').pop() ?? ''}`);
    }),
    completeUpload: vi.fn(async (_p: string, fid: string) => {
      calls.push(`complete:${fid}`);
    }),
    start: vi.fn(async () => {
      calls.push('start');
      return { projectId: 'p1', phase: 'P0', queued: ['t1'], waiting: [] };
    }),
    ...overrides,
  };
  return { d, calls };
}

const payload = { code: 'X', name: 'X', startFirstPhase: false } as const;

describe('submitProject (1a, 6a)', () => {
  it('thứ tự: tạo dự án → (presign → PUT → complete) từng file → start', async () => {
    const { d, calls } = deps();
    const out = await submitProject(payload, items(), initialProgress(items()), d);
    expect(calls).toEqual([
      'create',
      'presign:a.pdf',
      'put:a.pdf',
      'complete:rf-a.pdf',
      'presign:b.md',
      'put:b.md',
      'complete:rf-b.md',
      'start',
    ]);
    expect(out.outcome).toBe('started');
    expect(out.progress.projectId).toBe('p1');
    expect(out.progress.files).toEqual({
      f1: { state: 'done', pct: 100 },
      f2: { state: 'done', pct: 100 },
    });
    expect(out.progress.start?.queued).toEqual(['t1']);
  });

  it('mã trùng (409) → outcome code_taken, không tải file', async () => {
    const { d, calls } = deps({
      createProject: vi.fn(async () => {
        throw new ApiError(409, { message: 'trùng' });
      }),
    });
    const out = await submitProject(payload, items(), initialProgress(items()), d);
    expect(out.outcome).toBe('code_taken');
    expect(calls).toEqual([]);
  });

  it('một file lỗi: các file khác vẫn tải, KHÔNG start; thử lại chỉ file lỗi, không tạo trùng dự án', async () => {
    let fail = true;
    const { d, calls } = deps({
      putFile: vi.fn(async (url: string) => {
        if (url.endsWith('a.pdf') && fail) throw new Error('mạng');
        calls.push(`put:${url.split('/').pop() ?? ''}`);
      }),
    });
    const first = await submitProject(payload, items(), initialProgress(items()), d);
    expect(first.outcome).toBe('files_failed');
    expect(first.progress.files['f1']).toMatchObject({ state: 'failed', error: 'mạng' });
    expect(first.progress.files['f2']).toMatchObject({ state: 'done' });
    expect(d.start).not.toHaveBeenCalled();

    fail = false;
    calls.length = 0;
    const second = await submitProject(payload, items(), first.progress, d);
    expect(second.outcome).toBe('started');
    expect(calls).toEqual(['presign:a.pdf', 'put:a.pdf', 'complete:rf-a.pdf', 'start']);
    expect(d.createProject).toHaveBeenCalledTimes(1);
  });

  it('bỏ qua file lỗi rồi chạy', async () => {
    const { d } = deps({
      putFile: vi.fn(async () => {
        throw new Error('mạng');
      }),
    });
    const first = await submitProject(payload, items(), initialProgress(items()), d);
    expect(first.outcome).toBe('files_failed');
    const second = await submitProject(payload, items(), first.progress, d, { skipFailed: true });
    expect(second.outcome).toBe('started');
    expect(d.createUpload).toHaveBeenCalledTimes(2);
  });

  it('báo tiến độ upload theo %', async () => {
    const seen: number[] = [];
    const { d } = deps({
      putFile: vi.fn(
        async (_u: string, _h: Record<string, unknown>, _f: Blob, onPct: (n: number) => void) => {
          onPct(40);
          onPct(100);
        },
      ),
    });
    await submitProject(payload, items().slice(0, 1), initialProgress(items().slice(0, 1)), d, {
      onProgress: (p) => {
        const f = p.files['f1'];
        if (f) seen.push(f.pct);
      },
    });
    expect(seen).toContain(40);
    expect(seen.at(-1)).toBe(100);
  });

  it('start lỗi → outcome start_failed, gọi lại chỉ start', async () => {
    let ok = false;
    const { d, calls } = deps({
      start: vi.fn(async () => {
        if (!ok) throw new ApiError(503, {});
        calls.push('start');
        return { projectId: 'p1', phase: 'P0', queued: [], waiting: [] };
      }),
    });
    const first = await submitProject(payload, [], initialProgress([]), d);
    expect(first.outcome).toBe('start_failed');
    ok = true;
    calls.length = 0;
    const second = await submitProject(payload, [], first.progress, d);
    expect(second.outcome).toBe('started');
    expect(calls).toEqual(['start']);
  });
});

describe('uploadFiles (UI-04: tải thêm file cho dự án đã có)', () => {
  it('chỉ tải file chưa xong, trả trạng thái từng file', async () => {
    const { d, calls } = deps();
    const out = await uploadFiles('p9', items(), { f1: { state: 'done', pct: 100 } }, d);
    expect(calls).toEqual(['presign:b.md', 'put:b.md', 'complete:rf-b.md']);
    expect(out).toEqual({ f1: { state: 'done', pct: 100 }, f2: { state: 'done', pct: 100 } });
    expect(d.createProject).not.toHaveBeenCalled();
  });
});
