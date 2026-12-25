import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentJob, RunContext, RunEventKind } from '@agentic-pm/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { claudeExecutor, type ExecContext } from './executor.js';
import { prepareRepo } from './git.js';
import { createRemote } from './test/git-fixture.js';

const FAKE = join(import.meta.dirname, 'test', 'fake-claude.mjs');
const TASK = '01900000-0000-7000-8000-00000000000a';
const JOB: AgentJob = {
  taskId: TASK,
  projectId: '01900000-0000-7000-8000-00000000000b',
  attempt: 1,
  agentRole: 'analyst',
  skill: 'req-clarify',
  model: 'claude-sonnet-5-5',
  budget: { maxTokens: 5000, projectRemaining: null },
  timeoutMin: 100, // rộng: tránh timeout giả khi CI chậm; test timeout tự đặt 1
  rework: false,
  feedback: '',
};
const RUN = (scenario: string): RunContext => ({
  runId: '01900000-0000-7000-8000-0000000000aa',
  profile: {
    role: 'analyst',
    name: 'Analyst',
    model: 'claude-sonnet-5-5',
    systemPrompt: 'Bạn là Analyst.',
    allowedTools: ['Read', 'Write'],
    maxTurns: 10,
  },
  task: {
    id: TASK,
    title: 'Task mẫu',
    description: `SCENARIO:${scenario}`,
    skill: 'req-clarify',
    phase: 'P0',
    projectName: 'Sandbox',
    inputRefs: [],
    dueDate: null,
  },
  rework: false,
  attempt: 1,
  feedback: '',
  skill: null,
  notes: [],
  inputs: { requirementFiles: [], questions: [] },
  gates: [],
});

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((f) => f()));

async function setup(scenario: string, job: Partial<AgentJob> = {}) {
  const remote = createRemote();
  const root = mkdtempSync(join(tmpdir(), 'apm-exec-'));
  cleanups.push(remote.cleanup, () => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'ws');
  await prepareRepo({ cloneUrl: remote.url, token: 't', dir, branch: `agent/${TASK}` });
  const events: Array<{ kind: RunEventKind; text: string }> = [];
  let cancelCb: (() => void) | null = null;
  const ctx: ExecContext = {
    job: { ...JOB, ...job },
    run: RUN(scenario),
    dir,
    sink: { push: (kind, text) => void events.push({ kind, text }) },
    onCancel: (cb) => {
      cancelCb = cb;
    },
  };
  return { ctx, dir, events, cancel: () => cancelCb?.() };
}

const exec = (o: { auth?: 'oauth' | 'api_key' } = {}) =>
  claudeExecutor({
    bin: FAKE,
    auth: { kind: o.auth ?? 'oauth', value: 'tok-claude' },
    minuteMs: 300,
    killGraceMs: 100,
  });

describe('claudeExecutor (RUN-03)', () => {
  it('DoD: chạy task mẫu → stream thành log, commit của agent, success + token + cost', async () => {
    const s = await setup('success');
    const r = await exec()(s.ctx);
    expect(r).toEqual({
      status: 'success',
      usage: { tokensIn: 30, tokensOut: 35 },
      costUsd: 0.0123,
    });
    const kinds = s.events.map((e) => e.kind);
    expect(kinds).toEqual(
      expect.arrayContaining(['init', 'text', 'tool_use', 'tool_result', 'result']),
    );
    const text = s.events.map((e) => e.text).join('\n');
    expect(text).toContain('env-leak: none');
    expect(text).toContain('auth: oauth');
    expect(text).toContain('system: Bạn là Analyst.');
    expect(text).toMatch(/Chưa có SKILL\.md/);
    expect(existsSync(join(s.dir, 'analysis.md'))).toBe(true);
    // Prompt được lưu lại trong workspace để tra cứu
    expect(readFileSync(join(s.dir, '.agent', 'prompt.md'), 'utf8')).toContain('SCENARIO:success');
  });

  it('có SKILL.md trong .claude/skills/<skill> → nạp vào prompt; xác thực bằng API key', async () => {
    const s = await setup('success');
    mkdirSync(join(s.dir, '.claude', 'skills', 'req-clarify'), { recursive: true });
    writeFileSync(join(s.dir, '.claude', 'skills', 'req-clarify', 'SKILL.md'), 'HƯỚNG DẪN SKILL');
    const r = await exec({ auth: 'api_key' })(s.ctx);
    expect(r.status).toBe('success');
    expect(readFileSync(join(s.dir, '.agent', 'prompt.md'), 'utf8')).toContain('HƯỚNG DẪN SKILL');
    expect(s.events.map((e) => e.text).join('\n')).toContain('auth: api_key');
  });

  it('hết lượt (max turns) → failed', async () => {
    const s = await setup('maxturns');
    expect((await exec()(s.ctx)).status).toBe('failed');
  });

  it('hết hạn mức subscription → failed, log ghi rõ', async () => {
    const s = await setup('ratelimit');
    expect((await exec()(s.ctx)).status).toBe('failed');
    expect(s.events.map((e) => e.text).join('\n')).toMatch(/hết hạn mức/i);
  });

  it('Claude lỗi (exit ≠ 0) → failed, stderr vào log', async () => {
    const s = await setup('crash');
    expect((await exec()(s.ctx)).status).toBe('failed');
    expect(s.events.some((e) => e.kind === 'error' && e.text.includes('boom'))).toBe(true);
  });

  it('Claude bị dừng từ bên ngoài (signal) → failed, ghi signal', async () => {
    const s = await setup('selfkill');
    expect((await exec()(s.ctx)).status).toBe('failed');
    expect(s.events.some((e) => e.kind === 'error' && e.text.includes('SIGKILL'))).toBe(true);
  });

  it('vượt ngân sách token → dừng, budget_exceeded', async () => {
    const s = await setup('budget', { budget: { maxTokens: 2000, projectRemaining: null } });
    const r = await exec()(s.ctx);
    expect(r.status).toBe('budget_exceeded');
    expect(r.usage.tokensIn + r.usage.tokensOut).toBeGreaterThan(2000);
  });

  it('ngân sách còn lại của dự án nhỏ hơn → dùng mức nhỏ hơn', async () => {
    const s = await setup('budget', { budget: { maxTokens: 10_000_000, projectRemaining: 1000 } });
    expect((await exec()(s.ctx)).status).toBe('budget_exceeded');
  });

  it('quá timeout → timeout', async () => {
    const s = await setup('slow', { timeoutMin: 1 }); // 1 "phút" = 300ms trong test
    const t0 = Date.now();
    expect((await exec()(s.ctx)).status).toBe('timeout');
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it('PM cancel → dừng (kể cả khi bỏ qua SIGTERM), cancelled', async () => {
    const s = await setup('stubborn', { timeoutMin: 100 });
    const p = exec()(s.ctx);
    setTimeout(s.cancel, 300);
    expect((await p).status).toBe('cancelled');
  });
});
