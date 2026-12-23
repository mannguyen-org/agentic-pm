import { z } from 'zod';
import {
  type FetchLike,
  GitHubAppError,
  githubApiBase,
  RepoNameSchema,
  type RepoTokenProvider,
} from './token.js';

/**
 * Nguồn skill (SKL-01): đọc repo agentic-pm-skills bằng token chỉ đọc (`contents: read`).
 * Ghim theo commit mới nhất đụng vào `skills/<tên>/`, nên commit sửa skill khác không làm đổi SHA.
 */

const NAME_RE = /^_?[a-z0-9][a-z0-9-]{0,62}$/;

export interface ResolvedSkill {
  sha: string;
  /** Nội dung SKILL.md tại đúng `sha`. */
  skillMd: string;
}

export interface SkillsSource {
  /** null: repo chưa có thư mục skill hoặc chưa có SKILL.md. */
  resolve(name: string): Promise<ResolvedSkill | null>;
}

const CommitsSchema = z.array(z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/) }));

export function createSkillsSource(o: {
  tokens: RepoTokenProvider;
  owner: string;
  repo: string;
  fetch?: FetchLike;
  /** QA-01: mặc định https://api.github.com. */
  apiUrl?: string;
}): SkillsSource {
  const fetchFn: FetchLike = o.fetch ?? ((url, init) => fetch(url, init));
  const API = githubApiBase(o.apiUrl);
  const repo = RepoNameSchema.parse(o.repo);

  return {
    async resolve(name) {
      if (!NAME_RE.test(name)) throw new Error(`Tên skill không hợp lệ: ${name}`);
      const { token } = await o.tokens.getRepoToken(repo, { contents: 'read' });
      const get = async (path: string, accept: string): Promise<Response | null> => {
        const res = await fetchFn(`${API}${path}`, {
          headers: {
            accept,
            authorization: `Bearer ${token}`,
            'x-github-api-version': '2022-11-28',
            'user-agent': 'agentic-pm-bot',
          },
        });
        if (res.ok) return res;
        if (res.status === 404 && path.includes('/contents/')) return null;
        const text = await res.text().catch(() => '');
        const msg = text.replaceAll(token, '<redacted>').slice(0, 200);
        throw new GitHubAppError(`GitHub GET ${path} → ${res.status}: ${msg}`, res.status);
      };

      const base = `/repos/${encodeURIComponent(o.owner)}/${repo}`;
      const q = new URLSearchParams({ path: `skills/${name}`, per_page: '1' });
      const commitsRes = await get(
        `${base}/commits?${q.toString()}`,
        'application/vnd.github+json',
      );
      const commits = CommitsSchema.parse(await commitsRes?.json());
      const sha = commits[0]?.sha;
      if (!sha) return null;
      const md = await get(
        `${base}/contents/skills/${name}/SKILL.md?ref=${sha}`,
        'application/vnd.github.raw+json',
      );
      if (!md) return null;
      return { sha, skillMd: await md.text() };
    },
  };
}
