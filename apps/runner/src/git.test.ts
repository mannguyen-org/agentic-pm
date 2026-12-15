import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GitError, gitAuthEnv, prepareRepo, pushBranch, runGit } from './git.js';
import { createRemote, type RemoteFixture } from './test/git-fixture.js';

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((f) => f()));
const remote = (): RemoteFixture => {
  const r = createRemote();
  cleanups.push(r.cleanup);
  return r;
};
const workdir = () => {
  const d = mkdtempSync(join(tmpdir(), 'apm-git-'));
  cleanups.push(() => rmSync(d, { recursive: true, force: true }));
  return join(d, 'repo');
};
const BRANCH = 'agent/01900000-0000-7000-8000-00000000000a';

describe('git (execFile, không qua shell)', () => {
  it('token đi qua biến môi trường GIT_CONFIG_*, không nằm trong tham số dòng lệnh', () => {
    const env = gitAuthEnv('ghs_secret');
    expect(env).toMatchObject({
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'http.extraHeader',
      GIT_TERMINAL_PROMPT: '0',
    });
    const header = env['GIT_CONFIG_VALUE_0'] ?? '';
    expect(header).toMatch(/^AUTHORIZATION: basic /);
    expect(Buffer.from(header.replace('AUTHORIZATION: basic ', ''), 'base64').toString()).toBe(
      'x-access-token:ghs_secret',
    );
  });

  it('DoD: clone + tạo branch agent/<task> + push lên remote', async () => {
    const r = remote();
    const dir = workdir();
    const res = await prepareRepo({ cloneUrl: r.url, token: 'ghs_t', dir, branch: BRANCH });
    expect(res).toEqual({ existed: false });
    expect(existsSync(join(dir, 'README.md'))).toBe(true);
    expect((await runGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir })).trim()).toBe(BRANCH);
    // Token không được ghi vào .git/config
    expect(readFileSync(join(dir, '.git', 'config'), 'utf8')).not.toContain('ghs_t');
    // RUN-04: .agent/ không bao giờ hiện trong git status (không bị commit)
    mkdirSync(join(dir, '.agent'));
    writeFileSync(join(dir, '.agent', 'result.json'), '{}');
    expect(await runGit(['status', '--porcelain'], { cwd: dir })).toBe('');

    await pushBranch({ dir, branch: BRANCH, token: 'ghs_t' });
    expect(r.branches()).toContain(BRANCH);
  });

  it('rework: branch đã có trên remote → checkout đúng branch đó (giữ commit cũ)', async () => {
    const r = remote();
    r.addBranch(BRANCH, 'rework.txt');
    const dir = workdir();
    const res = await prepareRepo({ cloneUrl: r.url, token: 'ghs_t', dir, branch: BRANCH });
    expect(res).toEqual({ existed: true });
    expect(existsSync(join(dir, 'rework.txt'))).toBe(true);
  });

  it('lỗi git → GitError, thông điệp đã che token', async () => {
    const dir = workdir();
    const err = await prepareRepo({
      cloneUrl: 'file:///khong/ton/tai/ghs_leak.git',
      token: 'ghs_leak',
      dir,
      branch: BRANCH,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitError);
    expect(String(err)).not.toContain('ghs_leak');
    expect(String(err)).toContain('***');
  });

  it('lỗi git không kèm token → GitError nguyên văn', async () => {
    await expect(runGit(['khong-co-lenh-nay'], { cwd: workdir() })).rejects.toBeInstanceOf(
      GitError,
    );
  });
});
