import { describe, expect, it } from 'vitest';
import {
  agentBranch,
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_TTL_S,
  heartbeatKeys,
  parseGithubRepoUrl,
  repoAccessSchema,
} from './runner.js';

const TASK = '01900000-0000-7000-8000-00000000000a';

describe('runner: quy ước chung (RUN-02)', () => {
  it('branch của agent: agent/<taskId>', () => {
    expect(agentBranch(TASK)).toBe(`agent/${TASK}`);
  });

  it('heartbeat 30 giây, hết hạn 90 giây; key theo tiền tố queue', () => {
    expect(HEARTBEAT_INTERVAL_MS).toBe(30_000);
    expect(HEARTBEAT_TTL_S).toBe(90);
    expect(heartbeatKeys('apm').runner('r1')).toBe('apm:runner:r1');
    expect(heartbeatKeys('apm').run(TASK)).toBe(`apm:run:${TASK}`);
  });

  it('parseGithubRepoUrl: chỉ nhận https://github.com/<org>/<repo> đúng org (không phân biệt hoa thường)', () => {
    expect(
      parseGithubRepoUrl('https://github.com/mannguyen-org/agentic-pm-sandbox', 'mannguyen-org'),
    ).toEqual({
      owner: 'mannguyen-org',
      repo: 'agentic-pm-sandbox',
    });
    expect(parseGithubRepoUrl('https://github.com/MannGuyen-Org/x.git', 'mannguyen-org')).toEqual({
      owner: 'mannguyen-org',
      repo: 'x',
    });
    expect(parseGithubRepoUrl('https://github.com/mannguyen-org/x/', 'mannguyen-org')?.repo).toBe(
      'x',
    );
    for (const bad of [
      'https://github.com/other-org/x',
      'http://github.com/mannguyen-org/x',
      'https://gitlab.com/mannguyen-org/x',
      'https://github.com/mannguyen-org',
      'https://github.com/mannguyen-org/x/tree/main',
      'https://github.com/mannguyen-org/..',
      'git@github.com:mannguyen-org/x.git',
      'không phải url',
    ]) {
      expect(parseGithubRepoUrl(bad, 'mannguyen-org'), bad).toBeNull();
    }
  });

  it('repoAccessSchema: phản hồi của API cho runner', () => {
    const ok = {
      cloneUrl: 'https://github.com/mannguyen-org/x.git',
      token: 'ghs_abc',
      expiresAt: '2026-12-27T09:00:00.000Z',
      branch: `agent/${TASK}`,
    };
    expect(repoAccessSchema.parse(ok)).toEqual({ ...ok, skills: null });
    expect(repoAccessSchema.safeParse({ ...ok, token: '' }).success).toBe(false);
    expect(repoAccessSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });

  it('SKL-01: kèm token chỉ đọc repo skills; API cũ không gửi thì null', () => {
    const base = {
      cloneUrl: 'https://github.com/mannguyen-org/x.git',
      token: 'ghs_abc',
      expiresAt: '2026-12-27T09:00:00.000Z',
      branch: `agent/${TASK}`,
    };
    const skills = {
      cloneUrl: 'https://github.com/mannguyen-org/agentic-pm-skills.git',
      token: 'ghs_read',
      expiresAt: '2026-12-27T09:00:00.000Z',
    };
    expect(repoAccessSchema.parse({ ...base, skills })).toEqual({ ...base, skills });
    expect(repoAccessSchema.parse(base)).toEqual({ ...base, skills: null });
    expect(repoAccessSchema.safeParse({ ...base, skills: { ...skills, token: '' } }).success).toBe(
      false,
    );
  });
});
