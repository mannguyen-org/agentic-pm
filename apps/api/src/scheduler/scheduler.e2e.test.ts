/**
 * E2E SCH-01 (Scheduler) trên Postgres + Redis thật, không có runner.
 * DoD: lịch 08:00 (daily-run) tự giao job; watchdog gỡ được run treo.
 */
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { type AgentJob, QUEUE_NAME } from '@agentic-pm/shared';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { runCli } from '../cli.js';
import { loadConfig } from '../config/config.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createPrismaClient } from '../db/prisma.js';
import { resetDatabase } from '../db/reset.js';
import { QueueService } from '../queue/queue.service.js';
import { pmBearer, serviceBearer } from '../test/helpers.js';

const dbUrl = process.env['DATABASE_URL'];
const redisUrl = process.env['REDIS_URL'];
const JWT = 'scheduler-e2e-secret-'.repeat(3);
const PREFIX = `apm-sch-${randomUUID().slice(0, 8)}`;
const ENV = {
  DATABASE_URL: dbUrl,
  REDIS_URL: redisUrl,
  QUEUE_PREFIX: PREFIX,
  LOG_LEVEL: 'silent',
  JWT_SECRET: JWT,
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64'),
};

interface Execution {
  id: string;
  job: string;
  trigger: string;
  triggeredBy: string;
  status: string;
  startedAt: string;
  endedAt: string | null;
  result: Record<string, unknown> | null;
  error: string | null;
}

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

describe.skipIf(!dbUrl || !redisUrl)('SCH-01 · scheduler', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let queue: Queue<AgentJob>;
  let pm = '';
  let scheduler = '';
  let reporter = '';
  let runner = '';
  let seq = 0;
  let projectId = '';
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  /** Task P0 nháp của dự án test (không tự chạy). */
  const draftTask = async () =>
    (
      (
        await http()
          .post(`/projects/${projectId}/tasks`)
          .set(auth(pm))
          .send({ phase: 'P0', title: `Việc ${++seq}`, agentRole: 'analyst', skill: 'x' })
          .expect(201)
      ).body as { id: string }
    ).id;

  const task = (id: string) => db.task.findUniqueOrThrow({ where: { id } });
  const jobsFor = async (taskId: string) =>
    (await queue.getJobs(['waiting', 'prioritized', 'delayed'])).filter(
      (j) => j.data.taskId === taskId,
    );
  const runJob = (job: string, token = scheduler) =>
    http().post(`/jobs/${job}/run`).set(auth(token));

  beforeAll(async () => {
    await resetDatabase(dbUrl ?? '');
    db = createPrismaClient(dbUrl ?? '');
    pm = await pmBearer(db, JWT);
    scheduler = await serviceBearer(db, 'scheduler');
    reporter = await serviceBearer(db, 'reporter');
    runner = await serviceBearer(db, 'runner');
    app = await createApp(loadConfig(ENV));
    await app.init();
    queue = new Queue<AgentJob>(QUEUE_NAME, {
      connection: new Redis(redisUrl ?? '', { maxRetriesPerRequest: null }),
      prefix: PREFIX,
    });
  }, 120_000);

  /** Mỗi test một dự án mới; việc của test trước không giữ chỗ chạy (giới hạn song song). */
  beforeEach(async () => {
    await db.task.updateMany({
      where: { status: { in: ['queued', 'running'] } },
      data: { status: 'approved', dispatchedAt: null },
    });
    await queue.obliterate({ force: true });
    projectId = (
      (
        await http()
          .post('/projects')
          .set(auth(pm))
          .send({ code: `SCH-${++seq}`, name: 'Dự án lịch', startFirstPhase: false })
          .expect(201)
      ).body as { id: string }
    ).id;
    // Chỉ test task tự tạo, không để task mẫu P0 chen vào.
    await db.task.deleteMany({ where: { phase: { projectId } } });
  });

  afterAll(async () => {
    await queue?.obliterate({ force: true }).catch(() => undefined);
    await queue?.close();
    await app?.close();
    await db?.$disconnect();
  });

  it('DoD 08:00: daily-run (CLI) giao task đang chờ cho runner và ghi lịch sử', async () => {
    const id = await draftTask();
    // Task vào hàng đợi lúc đêm, notBefore đã qua: chưa ai giao (vd. retry backoff).
    await db.task.update({
      where: { id },
      data: { status: 'queued', dispatchedAt: null, notBefore: minutesAgo(5) },
    });
    const out: string[] = [];
    const code = await runCli(['daily-run'], ENV, (line) => out.push(line));
    expect(code).toBe(0);
    expect((await task(id)).dispatchedAt).not.toBeNull();
    expect(await jobsFor(id)).toHaveLength(1);
    const last = await db.jobExecution.findFirstOrThrow({
      where: { job: 'daily-run' },
      orderBy: { startedAt: 'desc' },
    });
    expect(last).toMatchObject({
      status: 'success',
      trigger: 'cron',
      triggeredBy: 'scheduler:scheduler',
    });
    expect(last.result).toMatchObject({ dispatched: [id] });
    expect(out.join('\n')).toContain('daily-run: success');
    expect(await db.auditLog.count({ where: { action: 'job.run', entityId: last.id } })).toBe(1);
  });

  it('CLI: job lạ → mã lỗi 2, không ghi lịch sử', async () => {
    const out: string[] = [];
    expect(await runCli(['daily-report'], ENV, (l) => out.push(l))).toBe(2);
    expect(out.join('\n')).toContain('daily-run, rework-run, watchdog, nightly-scan');
    expect(await db.jobExecution.count({ where: { job: 'daily-report' } })).toBe(0);
  });

  it('rework-run: task "cần sửa" vào lại hàng đợi và được giao', async () => {
    const id = await draftTask();
    await db.task.update({ where: { id }, data: { status: 'changes_requested', attempt: 1 } });
    const res = await runJob('rework-run').expect(200);
    const body = res.body as Execution;
    expect(body.status).toBe('success');
    expect(body.result).toMatchObject({ requeued: [id] });
    const t = await task(id);
    expect(t.status).toBe('queued');
    expect(t.dispatchedAt).not.toBeNull();
  });

  it('DoD watchdog: run treo bị đóng timeout, task fail rồi retry; job mất được giao lại; task mồ côi bị fail', async () => {
    // Có profile từ đây: run cần agent_profile (daily-run trước đó chạy với mặc định).
    const profile = await db.agentProfile.create({
      data: {
        role: 'analyst',
        name: 'Analyst',
        model: 'opus',
        allowedTools: ['Read'],
        maxTurns: 40,
        budgetTokens: 100_000,
      },
    });
    // (1) Run P0 (timeout 45 phút) mở từ 2 giờ trước, không có log.
    const hung = await draftTask();
    await db.task.update({ where: { id: hung }, data: { status: 'running', attempt: 1 } });
    const run = await db.agentRun.create({
      data: { taskId: hung, agentProfileId: profile.id, model: 'm', startedAt: minutesAgo(120) },
    });
    // (2) Job đã giao 40 phút trước mà runner chưa nhận.
    const lost = await draftTask();
    await db.task.update({
      where: { id: lost },
      data: { status: 'queued', dispatchedAt: minutesAgo(40) },
    });
    // (3) Task running nhưng không có run nào mở, 20 phút không đổi.
    const orphan = await draftTask();
    await db.task.update({ where: { id: orphan }, data: { status: 'running', attempt: 1 } });
    await db.$executeRaw`UPDATE "task" SET "updated_at" = ${minutesAgo(20)} WHERE "id" = ${orphan}::uuid`;
    // (4) Run đang chạy bình thường: không được đụng.
    const alive = await draftTask();
    await db.task.update({ where: { id: alive }, data: { status: 'running', attempt: 1 } });
    const aliveRun = await db.agentRun.create({
      data: { taskId: alive, agentProfileId: profile.id, model: 'm', startedAt: minutesAgo(5) },
    });

    const res = await runJob('watchdog').expect(200);
    const body = res.body as Execution;
    expect(body.status).toBe('success');
    expect(body.result).toMatchObject({
      timeoutRuns: [run.id],
      redispatched: [lost],
      orphanTasks: [orphan],
    });

    const closed = await db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
    expect(closed.exitStatus).toBe('timeout');
    expect(closed.endedAt).not.toBeNull();
    // fail(timeout) → retry tự động của RUN-01 (còn lượt) → queued
    const h = await task(hung);
    expect(h.lastFailure).toBe('timeout');
    expect(h.status).toBe('queued');

    const l = await task(lost);
    expect(l.dispatchedAt?.getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(await jobsFor(lost)).toHaveLength(1);

    const o = await task(orphan);
    expect(o.lastFailure).toBe('failed');
    expect(o.status).toBe('queued');

    expect(
      (await db.agentRun.findUniqueOrThrow({ where: { id: aliveRun.id } })).endedAt,
    ).toBeNull();
    expect((await task(alive)).status).toBe('running');
  });

  it('redispatch: bỏ qua task đã đổi trạng thái, chỉ gỡ job của task được trả chỗ', async () => {
    const queued = await draftTask();
    const other = await draftTask();
    const started = await draftTask();
    for (const id of [queued, other]) {
      await db.task.update({
        where: { id },
        data: { status: 'queued', dispatchedAt: null, notBefore: null },
      });
    }
    await runJob('daily-run').expect(200);
    expect(await jobsFor(queued)).toHaveLength(1);
    expect(await jobsFor(other)).toHaveLength(1);
    // Runner đã nhận `started` giữa chừng: không còn queued → không được trả chỗ.
    await db.task.update({ where: { id: started }, data: { status: 'running' } });
    await db.task.update({
      where: { id: queued },
      data: { notBefore: new Date(Date.now() + 60_000) },
    });

    const freed = await app.get(QueueService).redispatch([queued, started]);
    expect(freed).toEqual([queued]);
    expect(await jobsFor(queued)).toHaveLength(0);
    expect(await jobsFor(other)).toHaveLength(1);
    expect((await task(queued)).dispatchedAt).toBeNull();
  });

  it('nightly-scan: chưa có bước quét SCA → skipped, có ghi chú', async () => {
    const body = (await runJob('nightly-scan').expect(200)).body as Execution;
    expect(body.status).toBe('skipped');
    expect(body.result).toMatchObject({ note: expect.stringContaining('SCA') });
  });

  it('không chạy chồng: lần chạy đang dở → skipped; lần dở quá 1 giờ coi như đã chết', async () => {
    const stuck = await db.jobExecution.create({
      data: { job: 'watchdog', trigger: 'cron', triggeredBy: 'scheduler', status: 'running' },
    });
    const skipped = (await runJob('watchdog').expect(200)).body as Execution;
    expect(skipped.status).toBe('skipped');
    expect(skipped.result).toMatchObject({ reason: expect.stringContaining('đang chạy') });

    await db.jobExecution.update({ where: { id: stuck.id }, data: { startedAt: minutesAgo(61) } });
    const ok = (await runJob('watchdog').expect(200)).body as Execution;
    expect(ok.status).toBe('success');
    const dead = await db.jobExecution.findUniqueOrThrow({ where: { id: stuck.id } });
    expect(dead.status).toBe('failed');
    expect(dead.error).toContain('ngắt');
  });

  it('PM bấm Run now: ghi trigger manual và tên PM; lịch sử mới nhất trước, lọc theo job', async () => {
    const res = (await runJob('daily-run', pm).expect(200)).body as Execution;
    expect(res.trigger).toBe('manual');
    expect(res.triggeredBy).toMatch(/^pm:/);

    const all = (await http().get('/jobs/executions').set(auth(reporter)).expect(200))
      .body as Execution[];
    expect(all[0]?.id).toBe(res.id);
    const times = all.map((e) => new Date(e.startedAt).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);

    const only = (
      await http().get('/jobs/executions?job=watchdog&limit=2').set(auth(pm)).expect(200)
    ).body as Execution[];
    expect(only).toHaveLength(2);
    expect(only.every((e) => e.job === 'watchdog')).toBe(true);

    // Dashboard: mục Lịch đọc lần chạy gần nhất hôm nay.
    const dash = (await http().get('/dashboard').set(auth(pm)).expect(200)).body as {
      schedule: Array<{ job: string; execution: { status: string; trigger: string } | null }>;
    };
    expect(dash.schedule.find((s) => s.job === 'daily-run')?.execution).toMatchObject({
      status: 'success',
      trigger: 'manual',
    });
    expect(dash.schedule.find((s) => s.job === 'nightly-scan')?.execution).toMatchObject({
      status: 'skipped',
    });
  });

  it('phân quyền và tham số', async () => {
    await runJob('daily-run', reporter).expect(403);
    await runJob('daily-run', runner).expect(403);
    await http().post('/jobs/daily-run/run').expect(401);
    await runJob('daily-report').expect(400);
    await http().get('/jobs/executions?job=nope').set(auth(pm)).expect(400);
    await http().get('/jobs/executions?limit=0').set(auth(pm)).expect(400);
    await http().get('/jobs/executions').set(auth(runner)).expect(403);
  });
});
