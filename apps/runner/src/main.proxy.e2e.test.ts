/**
 * Sửa lỗi RUN-05 + SKL-02: runner nằm trong mạng `sandbox` không có đường ra Internet, mọi lối ra
 * phải qua proxy egress. File yêu cầu (URL ký sẵn tới Garage) cũng phải tải qua proxy; trước đây
 * `runJob` dùng fetch toàn cục của Node 22 (không đọc HTTPS_PROXY) nên báo "fetch failed".
 * Ở đây host của file chỉ tới được qua proxy giả, giống mạng sandbox thật.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { type AddressInfo, connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type AgentJob, ORIGINAL_DIR, QUEUE_NAME } from '@agentic-pm/shared';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, describe, expect, it } from 'vitest';
import type { ApiClient } from './api-client.js';
import { startRunner } from './main.js';
import { createRemote } from './test/git-fixture.js';

const url = process.env['REDIS_URL'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const FAKE = join(import.meta.dirname, 'test', 'fake-claude.mjs');

const servers: Server[] = [];
async function listen(s: Server): Promise<AddressInfo> {
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return s.address() as AddressInfo;
}

describe.skipIf(!url)('runner tải file yêu cầu qua proxy egress (RUN-05, SKL-02)', () => {
  const remote = createRemote();
  const root = mkdtempSync(join(tmpdir(), 'apm-proxy-'));
  const prefix = `apm-runner-proxy-${Date.now()}`;
  afterAll(() => {
    servers.splice(0).forEach((s) => s.close());
    remote.cleanup();
    rmSync(root, { recursive: true, force: true });
  });

  it('file yêu cầu ở host chỉ tới được qua proxy → run thành công, file vào docs/requirements/original', async () => {
    const TASK = '01900000-0000-7000-8000-0000000002aa';
    const body = '# Yêu cầu\nĐặt lịch spa\n';
    const s3 = await listen(createServer((_req, res) => res.end(body)));
    // Proxy giả kiểu Squid: chỉ nhận CONNECT/GET tuyệt đối tới host S3 giả, chuyển về server cục bộ.
    const proxied: string[] = [];
    const proxy = createServer((req, res) => {
      proxied.push(req.url ?? '');
      const up = new URL(req.url ?? '');
      if (up.hostname !== 's3-pm.example.test') {
        res.writeHead(403).end();
        return;
      }
      void fetch(`http://127.0.0.1:${s3.port}${up.pathname}`)
        .then((r) => r.text())
        .then((t) => res.end(t));
    });
    proxy.on('connect', (req, sock) => {
      proxied.push(req.url ?? '');
      const up = connect(s3.port, '127.0.0.1', () => {
        sock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        up.pipe(sock).pipe(up);
      });
    });
    const proxyAddr = await listen(proxy);

    const done: Array<Record<string, unknown>> = [];
    const api: ApiClient = {
      transition: (id, b) => {
        if (b['event'] !== 'start') done.push({ id, ...b });
        return Promise.resolve({ ok: true, status: 200 });
      },
      openRun: (id) =>
        Promise.resolve({
          runId: id.replace(/a$/, 'c'),
          profile: {
            role: 'analyst' as const,
            name: 'Analyst',
            model: 'claude-sonnet-5-5',
            systemPrompt: '',
            allowedTools: ['Read'],
            maxTurns: 5,
          },
          task: {
            id,
            title: 'Phân tích yêu cầu',
            description: 'SCENARIO:success',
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
          gates: [],
          inputs: {
            requirementFiles: [
              {
                id: '01900000-0000-7000-8000-0000000002f1',
                filename: 'Yêu cầu.md',
                path: 'yeu-cau.md',
                contentType: 'text/markdown',
                size: Buffer.byteLength(body),
                sha256: createHash('sha256').update(body).digest('hex'),
                url: 'http://s3-pm.example.test/agentic-pm/req/yeu-cau.md?X-Amz-Signature=abc',
              },
            ],
            questions: [],
          },
        }),
      postEvents: () => Promise.resolve({ cancelRequested: false }),
      finishRun: () => Promise.resolve(),
      requestUploads: () => Promise.resolve([]),
      putArtifact: () => Promise.resolve(),
      completeRun: (runId, result) => {
        done.push({ id: runId.replace(/c$/, 'a'), event: 'complete', summary: result.summary });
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
        runnerId: 'test-runner-proxy',
        concurrency: 1,
        claude: { bin: FAKE, auth: { kind: 'oauth', value: 'tok' } },
        disk: { warnPct: 99, refusePct: 100 },
        proxy: `http://127.0.0.1:${proxyAddr.port}`,
      },
      { api, flushMs: 50 },
    );
    const queue = new Queue<AgentJob>(QUEUE_NAME, {
      connection: new Redis(url ?? '', { maxRetriesPerRequest: null }),
      prefix,
    });
    try {
      await queue.add(
        'req-clarify',
        {
          taskId: TASK,
          projectId: '01900000-0000-7000-8000-0000000000bb',
          attempt: 1,
          agentRole: 'analyst',
          skill: 'req-clarify',
          model: 'sonnet',
          budget: { maxTokens: 100_000, projectRemaining: null },
          timeoutMin: 45,
          rework: false,
          feedback: '',
        },
        { jobId: `${TASK}-1` },
      );
      for (let i = 0; i < 200 && !done.some((d) => d['id'] === TASK); i++) await sleep(50);
      expect(done.find((d) => d['id'] === TASK)).toEqual({
        id: TASK,
        event: 'complete',
        summary: 'Đã phân tích',
      });
      expect(proxied.some((u) => u.includes('s3-pm.example.test'))).toBe(true);
      expect(remote.files(`agent/${TASK}`)).toContain(`${ORIGINAL_DIR}/yeu-cau.md`);
    } finally {
      await queue.close();
      await runner.close();
    }
  }, 30_000);
});
