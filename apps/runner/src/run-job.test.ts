import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentJob } from '@agentic-pm/shared';
import { afterEach, describe, expect, it } from 'vitest';
import type { ApiClient } from './api-client.js';
import { placeholderExecutor } from './executor.js';
import { type RunDeps, runJob } from './run-job.js';
import { createRemote } from './test/git-fixture.js';

const TASK = '01900000-0000-7000-8000-00000000000a';
const JOB: AgentJob = {
  taskId: TASK,
  projectId: '01900000-0000-7000-8000-00000000000b',
  attempt: 1,
  agentRole: 'analyst',
  skill: 'req-clarify',
  model: 'sonnet',
  budget: { maxTokens: 1000, projectRemaining: null },
  timeoutMin: 45,
  rework: false,
  feedback: '',
};

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((f) => f()));

function harness(opts: { startStatus?: number; accessFails?: boolean } = {}) {
  const remote = createRemote();
  const root = mkdtempSync(join(tmpdir(), 'apm-runs-'));
  cleanups.push(remote.cleanup, () => rmSync(root, { recursive: true, force: true }));
  const transitions: Array<Record<string, unknown>> = [];
  const runs: Array<string | null> = [];
  const api: ApiClient = {
    transition: (_id, body) => {
      transitions.push(body);
      const status = body['event'] === 'start' ? (opts.startStatus ?? 200) : 200;
      return Promise.resolve({ ok: status === 200, status });
    },
    repoAccess: () =>
      opts.accessFails
        ? Promise.reject(new Error('Dự án chưa có repo'))
        : Promise.resolve({
            cloneUrl: remote.url,
            token: 'ghs_t',
            expiresAt: '2026-12-27T09:00:00.000Z',
            branch: `agent/${TASK}`,
          }),
  };
  const logs: string[] = [];
  const deps: RunDeps = {
    api,
    workspacesDir: root,
    heartbeat: { setRun: (t) => void runs.push(t) },
    executor: placeholderExecutor,
    log: (m) => void logs.push(m),
  };
  return { remote, root, transitions, runs, deps, logs };
}

describe('runJob: một job từ đầu đến cuối', () => {
  it('DoD: start → clone → branch agent/<task> → push → complete; workspace đã dọn', async () => {
    const h = harness();
    await runJob(JOB, 'job-1', h.deps);
    expect(h.transitions).toEqual([{ event: 'start' }, { event: 'complete' }]);
    expect(h.remote.branches()).toContain(`agent/${TASK}`);
    expect(readdirSync(h.root)).toEqual([]);
    expect(h.runs).toEqual([TASK, null]);
  });

  it('start bị từ chối (task đã đổi trạng thái) → bỏ job, không clone', async () => {
    const h = harness({ startStatus: 409 });
    await runJob(JOB, 'job-2', h.deps);
    expect(h.transitions).toEqual([{ event: 'start' }]);
    expect(h.remote.branches()).toEqual(['main']);
    expect(h.logs.join('\n')).toMatch(/bỏ job/);
  });

  it('lỗi giữa chừng → fail(failed), vẫn dọn workspace và heartbeat', async () => {
    const h = harness({ accessFails: true });
    await runJob(JOB, 'job-3', h.deps);
    expect(h.transitions).toEqual([{ event: 'start' }, { event: 'fail', reason: 'failed' }]);
    expect(existsSync(join(h.root, 'job-3'))).toBe(false);
    expect(h.runs).toEqual([TASK, null]);
    expect(h.logs.join('\n')).toMatch(/Dự án chưa có repo/);
  });

  it('executor báo fail → gửi đúng lý do', async () => {
    const h = harness();
    await runJob(JOB, 'job-4', {
      ...h.deps,
      executor: () => Promise.resolve({ outcome: 'fail', reason: 'timeout' }),
    });
    expect(h.transitions.at(-1)).toEqual({ event: 'fail', reason: 'timeout' });
  });
});

describe('runJob: nhánh lỗi khác', () => {
  it('workspace trùng (job chạy chồng) → fail(failed), không xoá thư mục của job kia', async () => {
    const h = harness();
    mkdirSync(join(h.root, 'job-5'));
    await runJob(JOB, 'job-5', h.deps);
    expect(existsSync(join(h.root, 'job-5'))).toBe(true);
    expect(h.transitions.at(-1)).toEqual({ event: 'fail', reason: 'failed' });
    expect(h.runs).toEqual([TASK, null]);
  });

  it('executor ném giá trị không phải Error → vẫn ghi log và fail', async () => {
    const h = harness();
    await runJob(JOB, 'job-6', {
      ...h.deps,
      executor: () => Promise.reject('hỏng'),
    });
    expect(h.transitions.at(-1)).toEqual({ event: 'fail', reason: 'failed' });
    expect(h.logs.join('\n')).toMatch(/hỏng/);
  });
});
