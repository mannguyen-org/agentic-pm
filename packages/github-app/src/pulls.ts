import { z } from 'zod';
import { type FetchLike, GitHubAppError, RepoNameSchema, type RepoTokenProvider } from './token.js';

/**
 * Mở PR cho branch của agent (RUN-04, 1a): chỉ API gọi, bằng installation token thu hẹp về đúng
 * repo với quyền `pull_requests: write` và `contents: read` (GitHub cần đọc được branch, thiếu
 * thì trả 422 "not all refs are readable"). Rework: PR đang mở của branch được cập nhật mô tả.
 */

const API = 'https://api.github.com';

export interface PullRequestRef {
  url: string;
  number: number;
  /** false: PR đã có từ lần chạy trước (rework). */
  created: boolean;
}

export interface PullRequests {
  ensure(o: { repo: string; head: string; title: string; body: string }): Promise<PullRequestRef>;
}

const PrSchema = z.object({ html_url: z.string(), number: z.number() });
const RepoSchema = z.object({ default_branch: z.string() });

export function createPullRequests(o: {
  tokens: RepoTokenProvider;
  owner: string;
  fetch?: FetchLike;
}): PullRequests {
  const fetchFn: FetchLike = o.fetch ?? ((url, init) => fetch(url, init));

  return {
    async ensure({ repo, head, title, body }) {
      const name = RepoNameSchema.parse(repo);
      const { token } = await o.tokens.getRepoToken(name, {
        contents: 'read',
        pull_requests: 'write',
      });
      const call = async (method: string, path: string, payload?: unknown): Promise<unknown> => {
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
  };
}
