/** Runner thật với BullMQ + Redis thật; API giả, repo bare cục bộ đóng vai GitHub. */
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type AgentJob, QUEUE_NAME } from '@agentic-pm/shared';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, describe, expect, it } from 'vitest';
import type { ApiClient } from './api-client.js';
import { startRunner } from './main.js';
import { createRemote } from './test/git-fixture.js';

const url = process.env['REDIS_URL'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!url)('runner + BullMQ (RUN-02)', () => {
  const remote = createRemote();
  const root = mkdtempSync(join(tmpdir(), 'apm-main-'));
  const prefix = `apm-runner-${Date.now()}`;
  afterAll(() => {
    remote.cleanup();
    rmSync(root, { recursive: true, force: true });
  });

  it('nhận job từ queue, clone + tạo branch trên "repo test", báo complete, dọn workspace', async () => {
    const TASK = '01900000-0000-7000-8000-0000000000aa';
    const done: string[] = [];
    const api: ApiClient = {
      transition: (id, body) => {
        if (body['event'] === 'complete') done.push(id);
        return Promise.resolve({ ok: true, status: 200 });
      },
      repoAccess: (id) =>
        Promise.resolve({
          cloneUrl: remote.url,
          token: 'ghs_t',
          expiresAt: '2026-12-27T09:00:00.000Z',
          branch: `agent/${id}`,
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
        concurrency: 1,
      },
      { api },
    );
    const queue = new Queue<AgentJob>(QUEUE_NAME, {
      connection: new Redis(url ?? '', { maxRetriesPerRequest: null }),
      prefix,
    });
    try {
      const redis = new Redis(url ?? '');
      expect(await redis.get(`${prefix}:runner:test-runner`)).not.toBeNull();
      redis.disconnect();
      await queue.add(
        'req-clarify',
        {
          taskId: TASK,
          projectId: '01900000-0000-7000-8000-0000000000bb',
          attempt: 1,
          agentRole: 'analyst',
          skill: 'req-clarify',
          model: 'sonnet',
          budget: { maxTokens: 1000, projectRemaining: null },
          timeoutMin: 45,
          rework: false,
          feedback: '',
        },
        { jobId: `${TASK}-1` },
      );
      for (let i = 0; i < 200 && done.length === 0; i++) await sleep(50);
      expect(done).toEqual([TASK]);
      expect(remote.branches()).toContain(`agent/${TASK}`);
      expect(readdirSync(root)).toEqual([]);
    } finally {
      await queue.close();
      await runner.close();
    }
  }, 30_000);
});
