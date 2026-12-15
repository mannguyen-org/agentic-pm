/**
 * E2E RUN-01 (Queue BullMQ) trên Postgres + Redis thật.
 * DoD: test tải 20 job không vượt giới hạn song song (toàn hệ thống 4, mỗi dự án 2).
 */
import { randomUUID } from 'node:crypto';
import { type INestApplication, Logger } from '@nestjs/common';
import { type AgentJob, agentJobSchema, QUEUE_NAME } from '@agentic-pm/shared';
import { type Job, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { loadConfig } from '../config/config.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createPrismaClient } from '../db/prisma.js';
import { resetDatabase } from '../db/reset.js';
import { pmBearer, serviceBearer } from '../test/helpers.js';
import { QueueService } from './queue.service.js';

const dbUrl = process.env['DATABASE_URL'];
const redisUrl = process.env['REDIS_URL'];
const JWT = 'queue-e2e-secret-'.repeat(3);
const PREFIX = `apm-test-${randomUUID().slice(0, 8)}`;
const BACKOFF_MS = 300;
const CONFIG = {
  DATABASE_URL: dbUrl,
  REDIS_URL: redisUrl,
  QUEUE_PREFIX: PREFIX,
  QUEUE_RETRY_BACKOFF_MS: String(BACKOFF_MS),
  LOG_LEVEL: 'silent',
  JWT_SECRET: JWT,
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
};

type Behaviour = 'ok' | 'fail' | 'budget' | 'spend';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!dbUrl || !redisUrl)('RUN-01 · queue BullMQ', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let worker: Worker<AgentJob>;
  let pm = '';
  let runner = '';
  let scheduler = '';
  let reporter = '';
  let seq = 0;
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  // Hành vi của worker giả theo task, và số liệu đo được
  const behaviour = new Map<string, Behaviour>();
  const jobs: AgentJob[] = [];
  const runs: Array<{ taskId: string; startedAt: number }> = [];
  const running = new Map<string, number>(); // projectId → số run đang chạy
  let runningAll = 0;
  let maxAll = 0;
  let maxProject = 0;
  let activeJobs = 0;
  let maxActiveJobs = 0;
  const errors: string[] = [];

  const fire = (taskId: string, body: Record<string, unknown>, token = runner) =>
    http().post(`/tasks/${taskId}/transitions`).set(auth(token)).send(body);

  /** Worker giả: start → "chạy" 20–60 ms → complete / fail. Đo song song giữa start và kết thúc. */
  async function processJob(job: Job<AgentJob>): Promise<void> {
    activeJobs++;
    maxActiveJobs = Math.max(maxActiveJobs, activeJobs);
    try {
      const data = agentJobSchema.parse(job.data);
      jobs.push(data);
      const start = await fire(data.taskId, { event: 'start' });
      if (start.status !== 200) {
        errors.push(`start ${data.taskId}: ${start.status} ${JSON.stringify(start.body)}`);
        return;
      }
      runs.push({ taskId: data.taskId, startedAt: Date.now() });
      runningAll++;
      const n = (running.get(data.projectId) ?? 0) + 1;
      running.set(data.projectId, n);
      maxAll = Math.max(maxAll, runningAll);
      maxProject = Math.max(maxProject, n);
      await sleep(20 + Math.floor(Math.random() * 40));
      runningAll--;
      running.set(data.projectId, (running.get(data.projectId) ?? 1) - 1);
      const b = behaviour.get(data.taskId) ?? 'ok';
      if (b === 'spend') {
        // Run tiêu quá ngân sách dự án rồi lỗi thường
        const profile = await db.agentProfile.findUniqueOrThrow({ where: { role: 'analyst' } });
        await db.agentRun.create({
          data: { taskId: data.taskId, agentProfileId: profile.id, model: 'opus', tokensIn: 500 },
        });
      }
      const end =
        b === 'ok'
          ? await fire(data.taskId, { event: 'complete' })
          : await fire(data.taskId, {
              event: 'fail',
              reason: b === 'budget' ? 'budget_exceeded' : 'failed',
            });
      if (end.status !== 200) errors.push(`end ${data.taskId}: ${end.status}`);
    } finally {
      activeJobs--;
    }
  }

  const createProject = async () =>
    (
      await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code: `Q-${++seq}`, name: `Dự án queue ${seq}` })
        .expect(201)
    ).body as { id: string };

  /** Task P0 mới của PM, đã queue. */
  const queuedTask = async (projectId: string, over: Record<string, unknown> = {}) => {
    const t = (
      await http()
        .post(`/projects/${projectId}/tasks`)
        .set(auth(pm))
        .send({
          phase: 'P0',
          title: `Việc ${++seq}`,
          agentRole: 'analyst',
          skill: 'req-clarify',
          ...over,
        })
        .expect(201)
    ).body as { id: string };
    return t.id;
  };

  const queueAll = async (ids: string[]) => {
    for (const id of ids) await fire(id, { event: 'queue' }, pm).expect(200);
  };

  const statusOf = async (id: string) =>
    (await db.task.findUniqueOrThrow({ where: { id } })).status;

  const waitFor = async (what: string, check: () => Promise<boolean>, timeoutMs = 20_000) => {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      if (await check()) return;
      await sleep(25);
    }
    throw new Error(`hết giờ chờ: ${what}`);
  };

  beforeAll(async () => {
    await resetDatabase(dbUrl ?? '');
    db = createPrismaClient(dbUrl ?? '');
    pm = await pmBearer(db, JWT);
    runner = await serviceBearer(db, 'runner');
    scheduler = await serviceBearer(db, 'scheduler');
    reporter = await serviceBearer(db, 'reporter');
    await db.agentProfile.create({
      data: {
        role: 'analyst',
        name: 'Analyst',
        model: 'opus',
        allowedTools: ['Read'],
        maxTurns: 40,
        budgetTokens: 123_456,
      },
    });
    app = await createApp(loadConfig(CONFIG));
    await app.init();
    worker = new Worker<AgentJob>(QUEUE_NAME, processJob, {
      connection: new Redis(redisUrl ?? '', { maxRetriesPerRequest: null }),
      prefix: PREFIX,
      concurrency: 10, // cố ý cao hơn giới hạn: giới hạn phải đến từ queue/dispatcher
    });
  }, 120_000);

  afterAll(async () => {
    await worker?.close();
    await app?.close();
    await db?.$disconnect();
  });

  it('DoD: 20 job trên 3 dự án → không lúc nào quá 4 toàn hệ thống, quá 2 mỗi dự án', async () => {
    const projects = await Promise.all([createProject(), createProject(), createProject()]);
    const ids: string[] = [];
    for (const [i, p] of projects.entries()) {
      // Mỗi dự án có sẵn 1 task P0 (queued khi tạo) + task PM thêm: 7 + 7 + 6 = 20
      const own = await db.task.findMany({ where: { phase: { projectId: p.id } } });
      ids.push(...own.map((t) => t.id));
      const extra: string[] = [];
      for (let k = 0; k < (i < 2 ? 6 : 5); k++) extra.push(await queuedTask(p.id));
      ids.push(...extra);
      await queueAll(extra);
    }
    expect(ids).toHaveLength(20);

    await waitFor('20 task chạy xong', async () => {
      const done = await db.task.count({
        where: { id: { in: ids }, status: 'awaiting_review' },
      });
      return done === 20;
    });

    expect(errors).toEqual([]);
    expect(maxAll).toBeLessThanOrEqual(4);
    expect(maxProject).toBeLessThanOrEqual(2);
    expect(maxActiveJobs).toBeLessThanOrEqual(4);
    expect(maxAll).toBeGreaterThanOrEqual(3); // có chạy song song thật
    expect(runs.filter((r) => ids.includes(r.taskId))).toHaveLength(20); // mỗi task đúng 1 lần

    // Job mang đủ thông tin cho runner: model + budget theo agent_profile, timeout theo phase
    const job = jobs.find((j) => ids.includes(j.taskId));
    expect(job).toMatchObject({
      attempt: 1,
      agentRole: 'analyst',
      skill: 'req-clarify',
      model: 'opus',
      budget: { maxTokens: 123_456, projectRemaining: null },
      timeoutMin: 45,
      rework: false,
      feedback: '',
    });
    const ev = await db.domainEvent.count({ where: { type: 'task.dispatched' } });
    expect(ev).toBe(20);
  }, 60_000);

  it('retry 2 lần cách nhau ≥ backoff, lần lỗi thứ 3 → blocked (dead-letter)', async () => {
    const p = await createProject();
    const id = await queuedTask(p.id);
    behaviour.set(id, 'fail');
    await queueAll([id]);
    await waitFor('task blocked', async () => (await statusOf(id)) === 'blocked');

    const mine = runs.filter((r) => r.taskId === id).map((r) => r.startedAt);
    expect(mine).toHaveLength(3);
    expect((mine[1] ?? 0) - (mine[0] ?? 0)).toBeGreaterThanOrEqual(BACKOFF_MS);
    expect((mine[2] ?? 0) - (mine[1] ?? 0)).toBeGreaterThanOrEqual(BACKOFF_MS);
    expect(jobs.filter((j) => j.taskId === id).map((j) => j.attempt)).toEqual([1, 2, 3]);

    const events = (
      await db.domainEvent.findMany({ where: { aggregateId: id }, orderBy: { id: 'asc' } })
    ).map((e) => e.type);
    expect(events.filter((e) => e === 'run.failed')).toHaveLength(3);
    expect(events.at(-1)).toBe('task.blocked');
    const blockedAudit = await db.auditLog.findFirstOrThrow({
      where: {
        entityId: id,
        action: 'task.transition',
        payload: { path: ['to'], equals: 'blocked' },
      },
    });
    expect(blockedAudit.actor).toMatch(/^scheduler:/);
  }, 30_000);

  it('lỗi do hết ngân sách → blocked ngay, không retry', async () => {
    const p = await createProject();
    const id = await queuedTask(p.id);
    behaviour.set(id, 'budget');
    await queueAll([id]);
    await waitFor('task blocked', async () => (await statusOf(id)) === 'blocked');
    expect(runs.filter((r) => r.taskId === id)).toHaveLength(1);
  });

  it('còn lượt nhưng dự án hết ngân sách → không retry được, không block: giữ failed cho PM', async () => {
    const p = await createProject();
    await http().patch(`/projects/${p.id}`).set(auth(pm)).send({ tokenBudget: 100 }).expect(200);
    const id = await queuedTask(p.id);
    behaviour.set(id, 'spend');
    await queueAll([id]);
    await waitFor('run lỗi', async () => (await statusOf(id)) === 'failed');
    await sleep(300);
    expect(await statusOf(id)).toBe('failed');
    expect(jobs.find((j) => j.taskId === id)?.budget.projectRemaining).toBe(100);
  });

  it('rework: request changes → requeue → job mang rework + feedback của PM', async () => {
    const p = await createProject();
    const id = await queuedTask(p.id);
    await queueAll([id]);
    await waitFor('chạy xong', async () => (await statusOf(id)) === 'awaiting_review');
    await http()
      .post(`/tasks/${id}/request-changes`)
      .set(auth(pm))
      .send({ feedback: 'Thiếu NFR bảo mật' })
      .expect(200);
    await fire(id, { event: 'requeue' }, scheduler).expect(200);
    await waitFor('chạy lại xong', async () => (await statusOf(id)) === 'awaiting_review');
    const last = jobs.filter((j) => j.taskId === id).at(-1);
    expect(last).toMatchObject({ rework: true, attempt: 1 });
    expect(last?.feedback).toContain('Thiếu NFR bảo mật');
  });

  it('POST /queue/dispatch: scheduler/PM gọi được, trả task vừa giao; reporter/runner → 403', async () => {
    // Task queued lúc tạo dự án chưa có transition nào kích dispatch → cron/scheduler giao
    const p = await createProject();
    const [own] = await db.task.findMany({ where: { phase: { projectId: p.id } } });
    const res = await http().post('/queue/dispatch').set(auth(scheduler)).send({}).expect(200);
    expect(res.body.dispatched).toContain(own?.id);
    await waitFor('chạy xong', async () => (await statusOf(own?.id ?? '')) === 'awaiting_review');
    const again = await http().post('/queue/dispatch').set(auth(pm)).send({}).expect(200);
    expect(again.body.dispatched).toEqual([]);
    await http().post('/queue/dispatch').set(auth(reporter)).send({}).expect(403);
    await http().post('/queue/dispatch').set(auth(runner)).send({}).expect(403);
  });

  it('chưa cấu hình Redis → POST /queue/dispatch trả 503, transition vẫn chạy', async () => {
    const other = await createApp(loadConfig({ ...CONFIG, REDIS_URL: '' }));
    await other.init();
    try {
      await request(other.getHttpServer())
        .post('/queue/dispatch')
        .set(auth(scheduler))
        .send({})
        .expect(503);
    } finally {
      await other.close();
    }
  });

  it('lỗi kết nối Redis chỉ ghi cảnh báo, không làm sập API', () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const conn = (app.get(QueueService) as unknown as { connection: Redis }).connection;
    conn.emit('error', new Error('ECONNRESET'));
    expect(warn).toHaveBeenCalledWith('Redis: ECONNRESET');
    warn.mockRestore();
  });

  it('dự án tạm dừng không được giao job', async () => {
    const p = await createProject();
    await http().patch(`/projects/${p.id}`).set(auth(pm)).send({ status: 'paused' }).expect(200);
    const res = await http().post('/queue/dispatch').set(auth(scheduler)).send({}).expect(200);
    const own = await db.task.findMany({ where: { phase: { projectId: p.id } } });
    expect(res.body.dispatched).not.toContain(own[0]?.id);
    expect(own[0]?.status).toBe('queued');
  });
});
