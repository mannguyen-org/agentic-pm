import {
  type ArtifactUpload,
  type ArtifactUploadRequest,
  type RepoAccess,
  repoAccessSchema,
  type RunContext,
  runContextSchema,
  type RunEvent,
  type RunFinish,
  type RunResult,
  type DesignCheck,
  type MockCheck,
  type StoryCheck,
} from '@agentic-pm/shared';

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Runner gọi Orchestrator API bằng service token role runner. */
export interface ApiClient {
  transition(
    taskId: string,
    body: Record<string, unknown>,
  ): Promise<{ ok: boolean; status: number }>;
  repoAccess(taskId: string): Promise<RepoAccess>;
  /** RUN-03: mở run, nhận ngữ cảnh dựng prompt. */
  openRun(taskId: string): Promise<RunContext>;
  postEvents(runId: string, events: RunEvent[]): Promise<{ cancelRequested: boolean }>;
  finishRun(runId: string, body: RunFinish): Promise<void>;
  /** RUN-04: xin URL upload artifact (2a). */
  requestUploads(runId: string, files: ArtifactUploadRequest['files']): Promise<ArtifactUpload[]>;
  /** PUT thẳng lên kho bằng URL ký sẵn (không gửi token runner). */
  putArtifact(upload: ArtifactUpload, body: Buffer): Promise<void>;
  /** Sau finish(success): API mở PR, ghi artifact, câu hỏi; task → awaiting_review. */
  completeRun(
    runId: string,
    result: RunResult,
    checks?: RunChecks,
  ): Promise<{ taskStatus: string; prUrl: string | null }>;
}

/** Kết quả runner tự kiểm sau run (SKL-03 story, SKL-05 thiết kế, SKL-06 mock), gửi kèm complete. */
export interface RunChecks {
  storyCheck?: StoryCheck;
  designCheck?: DesignCheck;
  mockCheck?: MockCheck;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function createApiClient(o: {
  apiUrl: string;
  token: string;
  fetch?: FetchLike;
}): ApiClient {
  const base = o.apiUrl.replace(/\/+$/, '');
  const fetchFn: FetchLike = o.fetch ?? ((url, init) => fetch(url, init));
  const post = (path: string, body: unknown) =>
    fetchFn(`${base}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${o.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  /** POST, lỗi HTTP → ApiError có thông điệp từ API (không chứa token). */
  const call = async (label: string, path: string, body: unknown): Promise<unknown> => {
    const res = await post(path, body);
    const json: unknown = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (json as { error?: { message?: string } }).error?.message ?? res.statusText;
      throw new ApiError(`${label} ${res.status}: ${msg}`, res.status);
    }
    return json;
  };

  return {
    async transition(taskId, body) {
      const res = await post(`/tasks/${taskId}/transitions`, body);
      return { ok: res.ok, status: res.status };
    },
    async repoAccess(taskId) {
      return repoAccessSchema.parse(await call('repo-access', `/tasks/${taskId}/repo-access`, {}));
    },
    async openRun(taskId) {
      return runContextSchema.parse(await call('runs', `/tasks/${taskId}/runs`, {}));
    },
    async postEvents(runId, events) {
      const r = (await call('events', `/runs/${runId}/events`, { events })) as {
        cancelRequested?: boolean;
      };
      return { cancelRequested: r.cancelRequested === true };
    },
    async finishRun(runId, body) {
      await call('finish', `/runs/${runId}/finish`, body);
    },
    async requestUploads(runId, files) {
      const r = (await call('artifacts', `/runs/${runId}/artifacts`, { files })) as {
        uploads: ArtifactUpload[];
      };
      return r.uploads;
    },
    async putArtifact(upload, body) {
      const res = await fetchFn(upload.url, {
        method: 'PUT',
        headers: { 'content-type': upload.contentType },
        body: new Uint8Array(body),
      });
      if (!res.ok) throw new ApiError(`upload ${upload.path} ${res.status}`, res.status);
    },
    async completeRun(runId, result, checks) {
      const body = { result, ...checks };
      const r = (await call('complete', `/runs/${runId}/complete`, body)) as {
        taskStatus: string;
        prUrl: string | null;
      };
      return { taskStatus: r.taskStatus, prUrl: r.prUrl };
    },
  };
}
