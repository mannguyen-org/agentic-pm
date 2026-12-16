import { describe, expect, it } from 'vitest';
import { createSkillsSource } from './skills.js';
import { type FetchLike, GitHubAppError, type RepoTokenProvider } from './token.js';

const SHA1 = '1'.repeat(40);

const tokens: RepoTokenProvider & { asked: unknown[] } = {
  asked: [],
  getRepoToken(repo, permissions) {
    this.asked.push({ repo, permissions });
    return Promise.resolve({
      token: 'ghs_skills_read',
      expiresAt: new Date(),
      repo,
      permissions: { ...permissions, metadata: 'read' },
    });
  },
};

function fakeGitHub(o: { commits?: unknown[]; skillMd?: string | null; repoStatus?: number } = {}) {
  const calls: Array<{ url: string; auth: string; accept: string }> = [];
  const fetch: FetchLike = async (url, init) => {
    const u = String(url);
    const h = new Headers(init?.headers);
    calls.push({ url: u, auth: h.get('authorization') ?? '', accept: h.get('accept') ?? '' });
    if (o.repoStatus) {
      return Response.json({ message: 'Not Found ghs_skills_read' }, { status: o.repoStatus });
    }
    if (u.includes('/repos/acme/skills/commits?')) {
      return Response.json(o.commits ?? [{ sha: SHA1 }]);
    }
    if (u.includes('/repos/acme/skills/contents/skills/req-clarify/SKILL.md?ref=')) {
      if (o.skillMd === null) return Response.json({ message: 'Not Found' }, { status: 404 });
      return new Response(o.skillMd ?? '---\nname: req-clarify\n---\n');
    }
    return Response.json({ message: 'Not Found' }, { status: 404 });
  };
  return { fetch, calls };
}

describe('createSkillsSource (SKL-01): ghim skill theo commit mới nhất đụng vào thư mục', () => {
  it('commit mới nhất của skills/<tên> → SHA + SKILL.md tại đúng SHA đó; token chỉ đọc', async () => {
    tokens.asked = [];
    const gh = fakeGitHub();
    const src = createSkillsSource({ tokens, owner: 'acme', repo: 'skills', fetch: gh.fetch });
    expect(await src.resolve('req-clarify')).toEqual({
      sha: SHA1,
      skillMd: '---\nname: req-clarify\n---\n',
    });
    expect(tokens.asked).toEqual([{ repo: 'skills', permissions: { contents: 'read' } }]);
    const [commits, content] = gh.calls;
    expect(commits?.url).toBe(
      'https://api.github.com/repos/acme/skills/commits?path=skills%2Freq-clarify&per_page=1',
    );
    expect(content?.url).toBe(
      `https://api.github.com/repos/acme/skills/contents/skills/req-clarify/SKILL.md?ref=${SHA1}`,
    );
    expect(content?.accept).toBe('application/vnd.github.raw+json');
    expect(gh.calls.every((c) => c.auth === 'Bearer ghs_skills_read')).toBe(true);
  });

  it('chưa có thư mục skill hoặc chưa có SKILL.md → null (runner chạy theo mô tả task)', async () => {
    const none = createSkillsSource({
      tokens,
      owner: 'acme',
      repo: 'skills',
      fetch: fakeGitHub({ commits: [] }).fetch,
    });
    expect(await none.resolve('req-clarify')).toBeNull();
    const noMd = createSkillsSource({
      tokens,
      owner: 'acme',
      repo: 'skills',
      fetch: fakeGitHub({ skillMd: null }).fetch,
    });
    expect(await noMd.resolve('req-clarify')).toBeNull();
  });

  it('tên skill sai → lỗi, không gọi GitHub', async () => {
    const gh = fakeGitHub();
    const src = createSkillsSource({ tokens, owner: 'acme', repo: 'skills', fetch: gh.fetch });
    await expect(src.resolve('../etc')).rejects.toThrow(/Tên skill/);
    expect(gh.calls).toEqual([]);
  });

  it('GitHub lỗi (repo không có, App chưa được cấp) → GitHubAppError, đã che token', async () => {
    const src = createSkillsSource({
      tokens,
      owner: 'acme',
      repo: 'skills',
      fetch: fakeGitHub({ repoStatus: 404 }).fetch,
    });
    const err = await src.resolve('req-clarify').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitHubAppError);
    expect((err as GitHubAppError).status).toBe(404);
    expect((err as Error).message).not.toContain('ghs_skills_read');
  });

  it('commits trả dữ liệu lạ → lỗi schema', async () => {
    const src = createSkillsSource({
      tokens,
      owner: 'acme',
      repo: 'skills',
      fetch: fakeGitHub({ commits: [{ sha: 'xyz' }] }).fetch,
    });
    await expect(src.resolve('req-clarify')).rejects.toThrow();
  });
});
