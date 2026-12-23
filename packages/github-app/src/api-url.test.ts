import { describe, expect, it } from 'vitest';
import { createRepoBootstrapper } from './bootstrap.js';
import { createPullRequests } from './pulls.js';
import { createSkillsSource } from './skills.js';
import {
  createRepoTokenProvider,
  type FetchLike,
  type OrgTokenProvider,
  type RepoTokenProvider,
} from './token.js';
import { generateKeyPairSync } from 'node:crypto';

// QA-01: GITHUB_API_URL trỏ API sang GitHub giả trong E2E; mặc định vẫn là api.github.com.
const BASE = 'http://fake-github.test:4010';

function recorder(reply: (url: string) => Response) {
  const urls: string[] = [];
  const fetch: FetchLike = (url) => {
    urls.push(String(url));
    return Promise.resolve(reply(String(url)));
  };
  return { urls, fetch };
}

const tokens: RepoTokenProvider & OrgTokenProvider = {
  getRepoToken: (repo, permissions) =>
    Promise.resolve({ token: 't', expiresAt: new Date(), repo, permissions }),
  getOrgToken: (permissions) =>
    Promise.resolve({ token: 't', expiresAt: new Date(), repo: '', permissions }),
};

describe('apiUrl (QA-01)', () => {
  it('token provider gọi đúng base URL cấu hình, bỏ dấu / cuối', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const r = recorder((u) =>
      u.endsWith('/installation')
        ? Response.json({ id: 7 })
        : Response.json({
            token: 'ghs_x',
            expires_at: new Date(Date.now() + 3600e3).toISOString(),
          }),
    );
    const p = createRepoTokenProvider({
      appId: '1',
      privateKeyPem: pem,
      org: 'acme',
      fetch: r.fetch,
      apiUrl: `${BASE}/`,
    });
    await p.getRepoToken('demo', { contents: 'read' });
    expect(r.urls).toEqual([
      `${BASE}/orgs/acme/installation`,
      `${BASE}/app/installations/7/access_tokens`,
    ]);
  });

  it('pulls, skills, bootstrap dùng chung base URL', async () => {
    const r = recorder((u) => {
      if (u.includes('/pulls?')) return Response.json([]);
      if (u.endsWith('/pulls')) return Response.json({ html_url: 'x', number: 1 });
      if (u.includes('/commits?')) return Response.json([]);
      return Response.json({ default_branch: 'main' });
    });
    await createPullRequests({ tokens, owner: 'acme', fetch: r.fetch, apiUrl: BASE }).ensure({
      repo: 'demo',
      head: 'agent/1',
      title: 't',
      body: 'b',
    });
    await createSkillsSource({
      tokens,
      owner: 'acme',
      repo: 'skills',
      fetch: r.fetch,
      apiUrl: BASE,
    }).resolve('req-clarify');
    expect(r.urls.length).toBeGreaterThan(3);
    expect(r.urls.every((u) => u.startsWith(`${BASE}/repos/acme/`))).toBe(true);

    const b = recorder(() => Response.json({ message: 'boom' }, { status: 500 }));
    await expect(
      createRepoBootstrapper({
        tokens,
        owner: 'acme',
        templateRepo: 'tpl',
        fetch: b.fetch,
        apiUrl: BASE,
      }).bootstrap({
        name: 'demo',
        description: 'd',
        labels: [],
        codeowners: null,
        requiredCheck: 'ci',
      }),
    ).rejects.toThrow();
    expect(b.urls[0]).toBe(`${BASE}/repos/acme/demo`);
  });

  it('mặc định là https://api.github.com', async () => {
    const r = recorder(() => Response.json([]));
    await createSkillsSource({ tokens, owner: 'acme', repo: 'skills', fetch: r.fetch }).resolve(
      'req-clarify',
    );
    expect(r.urls[0]).toMatch(/^https:\/\/api\.github\.com\/repos\/acme\/skills\/commits\?/);
  });
});
