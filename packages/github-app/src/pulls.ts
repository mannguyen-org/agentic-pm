import { z } from 'zod';
import {
  type FetchLike,
  GitHubAppError,
  githubApiBase,
  RepoNameSchema,
  type RepoTokenProvider,
} from './token.js';

/**
 * Mở PR cho branch của agent (RUN-04, 1a): chỉ API gọi, bằng installation token thu hẹp về đúng
 * repo với quyền `pull_requests: write` và `contents: read` (GitHub cần đọc được branch, thiếu
 * thì trả 422 "not all refs are readable"). Rework: PR đang mở của branch được cập nhật mô tả.
 */

export interface PullRequestRef {
  url: string;
  number: number;
  /** false: PR đã có từ lần chạy trước (rework). */
  created: boolean;
}

export interface PullRequestFile {
  path: string;
  status: string;
  additions: number;
  deletions: number;
  /** null: file nhị phân hoặc diff quá lớn (GitHub không trả patch). */
  patch: string | null;
}

export interface PullRequests {
  ensure(o: { repo: string; head: string; title: string; body: string }): Promise<PullRequestRef>;
  /** UI-05: file và patch của PR, tối đa FILES_MAX_PAGES trang × 100 file. */
  files(o: { repo: string; number: number }): Promise<{
    files: PullRequestFile[];
    truncated: boolean;
  }>;
}

const FILES_PER_PAGE = 100;
const FILES_MAX_PAGES = 3;
const FileSchema = z.object({
  filename: z.string(),
  status: z.string(),
  additions: z.number(),
  deletions: z.number(),
  patch: z.string().optional(),
});

const PrSchema = z.object({ html_url: z.string(), number: z.number() });
const RepoSchema = z.object({ default_branch: z.string() });

export function createPullRequests(o: {
  tokens: RepoTokenProvider;
  owner: string;
  fetch?: FetchLike;
  /** QA-01: mặc định https://api.github.com. */
  apiUrl?: string;
}): PullRequests {
  const fetchFn: FetchLike = o.fetch ?? ((url, init) => fetch(url, init));
  const API = githubApiBase(o.apiUrl);

  const caller =
    (token: string) =>
    async (method: string, path: string, payload?: unknown): Promise<unknown> => {
      const res = await fetchFn(`${API}${path}`, {
        method,
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${token}`,
          'x-github-api-version': '2022-11-28',
          'user-agent': 'agentic-pm-bot',
          ...(payload ? { 'content-type': 'application/json' } : {}),
        },
        ...(payload ? { body: JSON.stringify(payload) } : {}),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const msg = text.replaceAll(token, '<redacted>').slice(0, 200);
        throw new GitHubAppError(`GitHub ${method} ${path} → ${res.status}: ${msg}`, res.status);
      }
      return res.json();
    };

  return {
    async ensure({ repo, head, title, body }) {
      const name = RepoNameSchema.parse(repo);
      const { token } = await o.tokens.getRepoToken(name, {
        contents: 'read',
        pull_requests: 'write',
      });
      const call = caller(token);
      const base = `/repos/${encodeURIComponent(o.owner)}/${name}`;
      const q = new URLSearchParams({ head: `${o.owner}:${head}`, state: 'open' });
      const open = z.array(PrSchema).parse(await call('GET', `${base}/pulls?${q.toString()}`));
      const found = open[0];
      if (found) {
        await call('PATCH', `${base}/pulls/${found.number}`, { body });
        return { url: found.html_url, number: found.number, created: false };
      }
      const { default_branch } = RepoSchema.parse(await call('GET', base));
      const pr = PrSchema.parse(
        await call('POST', `${base}/pulls`, { title, head, base: default_branch, body }),
      );
      return { url: pr.html_url, number: pr.number, created: true };
    },

    async files({ repo, number }) {
      const name = RepoNameSchema.parse(repo);
      const pr = z.number().int().positive().parse(number);
      const { token } = await o.tokens.getRepoToken(name, {
        contents: 'read',
        pull_requests: 'read',
      });
      const call = caller(token);
      const base = `/repos/${encodeURIComponent(o.owner)}/${name}/pulls/${pr}/files`;
      const files: PullRequestFile[] = [];
      for (let page = 1; page <= FILES_MAX_PAGES; page++) {
        const q = new URLSearchParams({ per_page: String(FILES_PER_PAGE), page: String(page) });
        const batch = z.array(FileSchema).parse(await call('GET', `${base}?${q.toString()}`));
        for (const f of batch) {
          files.push({
            path: f.filename,
            status: f.status,
            additions: f.additions,
            deletions: f.deletions,
            patch: f.patch ?? null,
          });
        }
        if (batch.length < FILES_PER_PAGE) return { files, truncated: false };
      }
      return { files, truncated: true };
    },
  };
}
