import { ApiError } from '@/api/fetcher';
import type { CreateProjectDto } from '@/api/generated/model';

/**
 * Trình tự gửi Wizard (UI-03, 1a + 6a): tạo dự án (P0 draft) → mỗi file presign → PUT → complete → start.
 * Gọi lại với `progress` cũ để tiếp tục: không tạo lại dự án, chỉ tải file chưa xong, rồi start.
 */

export interface UploadItem {
  id: string;
  file: Blob & { name: string };
  contentType: string;
}

export interface RepoBootstrapLike {
  status: string;
  warnings?: string[];
  error?: string | null;
}
export interface CreatedProjectLike {
  id: string;
  code: string;
  repoBootstrap?: RepoBootstrapLike | null;
}
export interface StartResultLike {
  projectId: string;
  phase: string;
  queued: string[];
  waiting: string[];
}

export interface SubmitDeps {
  createProject: (dto: CreateProjectDto) => Promise<CreatedProjectLike>;
  createUpload: (
    projectId: string,
    body: { filename: string; contentType: string; size: number },
  ) => Promise<{ file: { id: string }; upload: { url: string; headers: Record<string, unknown> } }>;
  putFile: (
    url: string,
    headers: Record<string, unknown>,
    file: Blob,
    onPct: (pct: number) => void,
  ) => Promise<void>;
  completeUpload: (projectId: string, fileId: string) => Promise<unknown>;
  start: (projectId: string) => Promise<StartResultLike>;
}

export type FileProgress =
  | { state: 'pending' | 'uploading' | 'done' | 'skipped'; pct: number }
  | { state: 'failed'; pct: number; error: string };

export interface SubmitProgress {
  projectId: string | null;
  project: CreatedProjectLike | null;
  files: Record<string, FileProgress>;
  start: StartResultLike | null;
}

export type SubmitOutcome =
  'started' | 'code_taken' | 'create_failed' | 'files_failed' | 'start_failed';

export interface SubmitResult {
  outcome: SubmitOutcome;
  progress: SubmitProgress;
  error?: string;
}

export function initialProgress(items: readonly UploadItem[]): SubmitProgress {
  return {
    projectId: null,
    project: null,
    files: Object.fromEntries(items.map((i) => [i.id, { state: 'pending', pct: 0 }])),
    start: null,
  };
}

export function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    const body = e.body as { message?: unknown } | null;
    const msg = body && typeof body === 'object' ? body.message : undefined;
    if (typeof msg === 'string') return msg;
    if (Array.isArray(msg)) return msg.map(String).join('; ');
    return e.message;
  }
  return e instanceof Error ? e.message : String(e);
}

export async function submitProject(
  dto: CreateProjectDto,
  items: readonly UploadItem[],
  prev: SubmitProgress,
  deps: SubmitDeps,
  opts: { skipFailed?: boolean; onProgress?: (p: SubmitProgress) => void } = {},
): Promise<SubmitResult> {
  let p: SubmitProgress = { ...prev, files: { ...prev.files } };
  const emit = (next: SubmitProgress): void => {
    p = next;
    opts.onProgress?.(p);
  };
  const setFile = (id: string, fp: FileProgress): void =>
    emit({ ...p, files: { ...p.files, [id]: fp } });

  if (!p.projectId) {
    try {
      const project = await deps.createProject(dto);
      emit({ ...p, projectId: project.id, project });
    } catch (e) {
      const outcome = e instanceof ApiError && e.status === 409 ? 'code_taken' : 'create_failed';
      return { outcome, progress: p, error: errorText(e) };
    }
  }
  const projectId = p.projectId as string;

  await uploadFiles(projectId, items, p.files, deps, {
    ...(opts.skipFailed ? { skipFailed: true } : {}),
    onFile: setFile,
  });

  if (items.some((i) => p.files[i.id]?.state === 'failed')) {
    return { outcome: 'files_failed', progress: p };
  }

  if (!p.start) {
    try {
      emit({ ...p, start: await deps.start(projectId) });
    } catch (e) {
      return { outcome: 'start_failed', progress: p, error: errorText(e) };
    }
  }
  return { outcome: 'started', progress: p };
}

/** PUT file lên URL presign bằng XHR để có tiến độ %. */
export function xhrPut(
  url: string,
  headers: Record<string, unknown>,
  file: Blob,
  onPct: (pct: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, String(v));
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) onPct((ev.loaded / ev.total) * 100);
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new Error(`Lưu trữ trả HTTP ${xhr.status}`));
    xhr.onerror = () => reject(new Error('Mất kết nối khi tải file'));
    xhr.send(file);
  });
}

export type UploadDeps = Pick<SubmitDeps, 'createUpload' | 'putFile' | 'completeUpload'>;

/**
 * Tải các file chưa xong lên dự án đã có (Wizard và tab Yêu cầu của UI-04):
 * presign → PUT → complete. File đã xong/bỏ qua thì giữ nguyên; lỗi ghi vào từng file.
 */
export async function uploadFiles(
  projectId: string,
  items: readonly UploadItem[],
  files: Readonly<Record<string, FileProgress>>,
  deps: UploadDeps,
  opts: { skipFailed?: boolean; onFile?: (id: string, fp: FileProgress) => void } = {},
): Promise<Record<string, FileProgress>> {
  const out: Record<string, FileProgress> = { ...files };
  const setFile = (id: string, fp: FileProgress): void => {
    out[id] = fp;
    opts.onFile?.(id, fp);
  };
  for (const item of items) {
    const cur = out[item.id] ?? { state: 'pending', pct: 0 };
    if (cur.state === 'done' || cur.state === 'skipped') continue;
    if (cur.state === 'failed' && opts.skipFailed) {
      setFile(item.id, { state: 'skipped', pct: 0 });
      continue;
    }
    setFile(item.id, { state: 'uploading', pct: 0 });
    try {
      const created = await deps.createUpload(projectId, {
        filename: item.file.name,
        contentType: item.contentType,
        size: item.file.size,
      });
      await deps.putFile(created.upload.url, created.upload.headers, item.file, (pct) =>
        setFile(item.id, { state: 'uploading', pct: Math.min(99, Math.round(pct)) }),
      );
      await deps.completeUpload(projectId, created.file.id);
      setFile(item.id, { state: 'done', pct: 100 });
    } catch (e) {
      setFile(item.id, { state: 'failed', pct: 0, error: errorText(e) });
    }
  }
  return out;
}
