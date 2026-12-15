/**
 * RUN-02 smoke (DoD): clone repo sandbox, tạo branch agent/smoke-<ts>, push, kiểm tra trên remote, rồi xoá.
 * Dùng thẳng GitHub App như API sẽ làm (token 1 repo, contents:write). Không in token.
 *
 *   GITHUB_APP_ID=... GITHUB_APP_PRIVATE_KEY_PATH=~/keys/agentic-pm-bot.pem \
 *     pnpm --filter @agentic-pm/runner smoke -- --repo agentic-pm-sandbox
 */
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRepoTokenProvider } from '@agentic-pm/github-app';
import { prepareRepo, pushBranch, runGit } from './git.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function loadKey(): string {
  const b64 = process.env['GITHUB_APP_PRIVATE_KEY_B64'];
  if (b64) return Buffer.from(b64, 'base64').toString('utf8');
  const path = process.env['GITHUB_APP_PRIVATE_KEY_PATH'];
  if (path) return readFileSync(path.replace(/^~(?=\/)/, homedir()), 'utf8');
  throw new Error('Cần GITHUB_APP_PRIVATE_KEY_PATH hoặc GITHUB_APP_PRIVATE_KEY_B64');
}

async function main(): Promise<number> {
  const appId = process.env['GITHUB_APP_ID'];
  const org = process.env['GITHUB_ORG'] ?? 'mannguyen-org';
  const repo = arg('repo') ?? 'agentic-pm-sandbox';
  if (!appId) throw new Error('Cần GITHUB_APP_ID');

  const provider = createRepoTokenProvider({ appId, privateKeyPem: loadKey(), org });
  const { token } = await provider.getRepoToken(repo, { contents: 'write' });
  const cloneUrl = `https://github.com/${org}/${repo}.git`;
  const branch = `agent/smoke-${Date.now()}`;
  const root = await mkdtemp(join(tmpdir(), 'runner-smoke-'));
  const dir = join(root, 'ws');
  let fail = 0;
  try {
    await prepareRepo({ cloneUrl, token, dir, branch });
    console.log(`PASS  clone ${org}/${repo} và tạo branch ${branch}`);
    await runGit(['commit', '--allow-empty', '-m', 'chore: RUN-02 smoke'], { cwd: dir });
    await pushBranch({ dir, branch, token });
    const heads = await runGit(['ls-remote', '--heads', 'origin', branch], { cwd: dir, token });
    if (heads.includes(`refs/heads/${branch}`))
      console.log(`PASS  branch ${branch} có trên remote`);
    else {
      console.log(`FAIL  không thấy ${branch} trên remote`);
      fail = 1;
    }
  } finally {
    await runGit(['push', 'origin', '--delete', branch], { cwd: dir, token }).then(
      () => console.log(`PASS  đã xoá ${branch} trên remote`),
      () => console.log(`INFO  không xoá được ${branch} (có thể chưa push)`),
    );
    await rm(root, { recursive: true, force: true });
  }
  return fail;
}

main().then(
  (code) => process.exit(code),
  (e: unknown) => {
    console.error(`FAIL  ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  },
);
