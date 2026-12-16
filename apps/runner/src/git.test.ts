import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { commitLeftovers, GitError, gitAuthEnv, prepareRepo, pushBranch, runGit } from './git.js';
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
    // RUN-05: thư mục artifact có sẵn, agent không phải mkdir (Bash mkdir bị chặn)
    expect(existsSync(join(dir, '.agent', 'artifacts'))).toBe(true);
    expect((await runGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir })).trim()).toBe(BRANCH);
    // Token không được ghi vào .git/config
    expect(readFileSync(join(dir, '.git', 'config'), 'utf8')).not.toContain('ghs_t');
    // RUN-04: .agent/ không bao giờ hiện trong git status (không bị commit)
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

  it('RUN-05: agent quên commit → commitLeftovers commit phần còn lại (trừ .agent/), báo true', async () => {
    const r = remote();
    const dir = workdir();
    await prepareRepo({ cloneUrl: r.url, token: 'ghs_t', dir, branch: BRANCH });
    mkdirSync(join(dir, 'docs', 'notes'), { recursive: true });
    writeFileSync(join(dir, 'docs', 'notes', 'n.md'), '# n');
    writeFileSync(join(dir, 'README.md'), '# đã sửa\n');
    writeFileSync(join(dir, '.agent', 'result.json'), '{}');
    expect(await commitLeftovers({ dir, message: 'chore(agent): t' })).toBe(true);
    expect(await runGit(['status', '--porcelain'], { cwd: dir })).toBe('');
    expect((await runGit(['log', '-1', '--format=%s|%an'], { cwd: dir })).trim()).toBe(
      'chore(agent): t|agentic-pm-bot',
    );
    await pushBranch({ dir, branch: BRANCH, token: 'ghs_t' });
    expect(r.files(BRANCH).sort()).toEqual(['README.md', 'docs/notes/n.md']);
  });

  it('RUN-05: không còn gì để commit → commitLeftovers không tạo commit, báo false', async () => {
    const r = remote();
    const dir = workdir();
    await prepareRepo({ cloneUrl: r.url, token: 'ghs_t', dir, branch: BRANCH });
    writeFileSync(join(dir, '.agent', 'result.json'), '{}');
    const before = await runGit(['rev-parse', 'HEAD'], { cwd: dir });
    expect(await commitLeftovers({ dir, message: 'chore(agent): t' })).toBe(false);
    expect(await runGit(['rev-parse', 'HEAD'], { cwd: dir })).toBe(before);
  });
});
