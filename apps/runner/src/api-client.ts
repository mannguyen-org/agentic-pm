import { type RepoAccess, repoAccessSchema } from '@agentic-pm/shared';

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Runner gọi Orchestrator API bằng service token role runner. */
export interface ApiClient {
  transition(
    taskId: string,
    body: Record<string, unknown>,
  ): Promise<{ ok: boolean; status: number }>;
  repoAccess(taskId: string): Promise<RepoAccess>;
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

  return {
    async transition(taskId, body) {
      const res = await post(`/tasks/${taskId}/transitions`, body);
      return { ok: res.ok, status: res.status };
    },
    async repoAccess(taskId) {
      const res = await post(`/tasks/${taskId}/repo-access`, {});
      const json: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = (json as { error?: { message?: string } }).error?.message ?? res.statusText;
        throw new ApiError(`repo-access ${res.status}: ${msg}`, res.status);
      }
      return repoAccessSchema.parse(json);
    },
  };
}
