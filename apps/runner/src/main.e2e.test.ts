/** Runner thật với BullMQ + Redis thật; API giả, repo bare cục bộ đóng vai GitHub, Claude giả. */
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type AgentJob, QUEUE_NAME, type RunEvent, runChannels } from '@agentic-pm/shared';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, describe, expect, it } from 'vitest';
import type { ApiClient } from './api-client.js';
import { startRunner } from './main.js';
import { createRemote } from './test/git-fixture.js';

const url = process.env['REDIS_URL'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const FAKE = join(import.meta.dirname, 'test', 'fake-claude.mjs');

describe.skipIf(!url)('runner + BullMQ + Claude giả (RUN-02, RUN-03, RUN-04)', () => {
  const remote = createRemote();
  const root = mkdtempSync(join(tmpdir(), 'apm-main-'));
  const prefix = `apm-runner-${Date.now()}`;
  afterAll(() => {
    remote.cleanup();
    rmSync(root, { recursive: true, force: true });
  });

  const ctxFor = (taskId: string, scenario: string) => ({
    runId: taskId.replace(/a$/, 'c'),
    profile: {
      role: 'analyst' as const,
      name: 'Analyst',
      model: 'claude-sonnet-5-5',
      systemPrompt: '',
      allowedTools: ['Read'],
      maxTurns: 5,
    },
    task: {
      id: taskId,
      title: 'Task mẫu',
      description: `SCENARIO:${scenario}`,
      skill: 'req-clarify',
      phase: 'P0' as const,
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

  it('DoD: job → Claude chạy task mẫu → log về API theo thời gian thực → push → complete; cancel qua Redis', async () => {
    const TASK = '01900000-0000-7000-8000-0000000000aa';
    const SLOW = '01900000-0000-7000-8000-0000000001aa';
    const done: Array<Record<string, unknown>> = [];
    const events = new Map<string, Array<RunEvent & { receivedAt: number }>>();
    const finished: string[] = [];
    const uploaded = new Map<string, string>();
    const api: ApiClient = {
      transition: (id, body) => {
        if (body['event'] !== 'start') done.push({ id, ...body });
        return Promise.resolve({ ok: true, status: 200 });
      },
      openRun: (id) => Promise.resolve(ctxFor(id, id === SLOW ? 'slow' : 'success')),
      postEvents: (runId, ev) => {
        const list = events.get(runId) ?? [];
        list.push(...ev.map((e) => ({ ...e, receivedAt: Date.now() })));
        events.set(runId, list);
        return Promise.resolve({ cancelRequested: false });
      },
      finishRun: (runId, body) => {
        finished.push(`${runId}:${body.exitStatus}`);
        return Promise.resolve();
      },
      requestUploads: (runId, files) =>
        Promise.resolve(
          files.map((f) => ({ path: f.path, url: `s3://${runId}/${f.path}`, contentType: 'x' })),
        ),
      putArtifact: (u, body) => {
        uploaded.set(u.url, body.toString());
        return Promise.resolve();
      },
      completeRun: (runId, result) => {
        const id = runId.replace(/c$/, 'a');
        done.push({ id, event: 'complete', summary: result.summary });
        return Promise.resolve({ taskStatus: 'awaiting_review', prUrl: null });
      },
      repoAccess: (id) =>
        Promise.resolve({
          cloneUrl: remote.url,
          token: 'ghs_t',
          expiresAt: '2026-12-27T09:00:00.000Z',
          branch: `agent/${id}`,
          skills: null,
        }),
    };
    const runner = await startRunner(
      {
        apiUrl: 'http://unused',
        runnerToken: 'unused',
        redisUrl: url ?? '',
        queuePrefix: prefix,
        workspacesDir: root,
        runnerId: 'test-runner',
        concurrency: 2,
        claude: { bin: FAKE, auth: { kind: 'oauth', value: 'tok' } },
        disk: { warnPct: 99, refusePct: 100 },
        proxy: null,
      },
      { api, flushMs: 50 },
    );
    const queue = new Queue<AgentJob>(QUEUE_NAME, {
      connection: new Redis(url ?? '', { maxRetriesPerRequest: null }),
      prefix,
    });
    const redis = new Redis(url ?? '');
    const job = (taskId: string): AgentJob => ({
      taskId,
      projectId: '01900000-0000-7000-8000-0000000000bb',
      attempt: 1,
      agentRole: 'analyst',
      skill: 'req-clarify',
      model: 'sonnet',
      budget: { maxTokens: 100_000, projectRemaining: null },
      timeoutMin: 45,
      rework: false,
      feedback: '',
    });
    try {
      expect(await redis.get(`${prefix}:runner:test-runner`)).not.toBeNull();
      await queue.add('req-clarify', job(SLOW), { jobId: `${SLOW}-1` });
      await queue.add('req-clarify', job(TASK), { jobId: `${TASK}-1` });
      for (let i = 0; i < 200 && !done.some((d) => d['id'] === TASK); i++) await sleep(50);
      expect(done.find((d) => d['id'] === TASK)).toEqual({
        id: TASK,
        event: 'complete',
        summary: 'Đã phân tích',
      });
      expect(remote.branches()).toContain(`agent/${TASK}`);
      expect(remote.files(`agent/${TASK}`)).not.toContain('.agent/result.json');
      expect(uploaded.get(`s3://${ctxFor(TASK, '').runId}/risks.md`)).toBe('# Rủi ro\n');
      const log = events.get(ctxFor(TASK, '').runId) ?? [];
      expect(log.map((e) => e.kind)).toEqual(
        expect.arrayContaining(['init', 'tool_use', 'result']),
      );
      // Realtime: mỗi event tới API trong < 2 giây kể từ lúc tạo
      for (const e of log) expect(e.receivedAt - Date.parse(e.at)).toBeLessThan(2000);
      expect(finished).toContain(`${ctxFor(TASK, '').runId}:success`);

      // Run chậm đang chạy: PM cancel qua Redis → dừng
      const slowRun = ctxFor(SLOW, '').runId;
      await redis.publish(
        runChannels(prefix).cancel,
        JSON.stringify({ runId: slowRun, taskId: SLOW }),
      );
      for (let i = 0; i < 200 && !done.some((d) => d['id'] === SLOW); i++) await sleep(50);
      expect(done.find((d) => d['id'] === SLOW)).toEqual({
        id: SLOW,
        event: 'fail',
        reason: 'cancelled',
      });
      expect(finished).toContain(`${slowRun}:cancelled`);
      expect(readdirSync(root)).toEqual([]);
    } finally {
      redis.disconnect();
      await queue.close();
      await runner.close();
    }
  }, 30_000);
});
