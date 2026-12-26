/**
 * E2E RUN-03: mở run, nhận log từ runner, phát realtime qua SSE, huỷ run, đóng run.
 * Postgres + Redis thật. DoD: log hiện realtime (< 2 giây).
 */
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { runChannels, runContextSchema } from '@agentic-pm/shared';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { loadConfig } from '../config/config.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createPrismaClient } from '../db/prisma.js';
import { resetDatabase } from '../db/reset.js';
import { pmBearer, serviceBearer } from '../test/helpers.js';

const dbUrl = process.env['DATABASE_URL'];
const redisUrl = process.env['REDIS_URL'];
const JWT = 'runs-e2e-secret-'.repeat(3);
const PREFIX = `apm-runs-${randomUUID().slice(0, 8)}`;
const BASE = {
  DATABASE_URL: dbUrl,
  LOG_LEVEL: 'silent',
  JWT_SECRET: JWT,
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64'),
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface SseMessage {
  id?: string;
  event?: string;
  data: string;
}

/** Đọc SSE bằng fetch: trả hàng đợi message và hàm đóng. */
async function openSse(url: string, token: string, lastEventId?: string) {
  const ac = new AbortController();
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'text/event-stream',
      ...(lastEventId ? { 'Last-Event-ID': lastEventId } : {}),
    },
    signal: ac.signal,
  });
  const messages: Array<SseMessage & { at: number }> = [];
  let ended = false;
  if (res.ok && res.body) {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    void (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i: number;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const m: SseMessage = { data: '' };
            for (const l of block.split('\n')) {
              if (l.startsWith('id: ')) m.id = l.slice(4);
              else if (l.startsWith('event: ')) m.event = l.slice(7);
              else if (l.startsWith('data: ')) m.data += l.slice(6);
            }
            if (m.data || m.event) messages.push({ ...m, at: Date.now() });
          }
        }
      } catch {
        // abort
      }
      ended = true;
    })();
  }
  const waitFor = async (pred: (m: SseMessage[]) => boolean, ms = 5000) => {
    const until = Date.now() + ms;
    while (!pred(messages)) {
      if (Date.now() > until) throw new Error(`SSE timeout: ${JSON.stringify(messages)}`);
      await sleep(20);
    }
  };
  return { res, messages, waitFor, isEnded: () => ended, close: () => ac.abort() };
}

describe.skipIf(!dbUrl || !redisUrl)('RUN-03 · runs, log realtime, cancel', () => {
  let app: INestApplication;
  let base = '';
  let db: PrismaClient;
  let pm = '';
  let runner = '';
  let reporter = '';
  let seq = 0;
  const sub = new Redis(redisUrl ?? '');
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  /** Dự án mới, task P0 đã start bởi runner. */
  const startedTask = async (start = true) => {
    const p = (
      await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code: `RN-${++seq}`, name: `Dự án ${seq}` })
        .expect(201)
    ).body as { id: string };
    const [t] = await db.task.findMany({ where: { phase: { projectId: p.id } } });
    const taskId = t?.id ?? '';
    if (start) {
      await http()
        .post(`/tasks/${taskId}/transitions`)
        .set(auth(runner))
        .send({ event: 'start' })
        .expect(200);
    }
    return { projectId: p.id, taskId };
  };
  const openRun = async (taskId: string) =>
    (await http().post(`/tasks/${taskId}/runs`).set(auth(runner)).send({}).expect(201)).body as {
      runId: string;
    };
  const openRun2 = (taskId: string) =>
    http().post(`/tasks/${taskId}/runs`).set(auth(runner)).send({}).expect(201);
  const ev = (n: number, text: string, kind = 'text') => ({
    seq: n,
    at: new Date().toISOString(),
    kind,
    text,
  });
  const post = (runId: string, events: unknown[]) =>
    http().post(`/runs/${runId}/events`).set(auth(runner)).send({ events });
  const finish = (runId: string, exitStatus = 'success') =>
    http()
      .post(`/runs/${runId}/finish`)
      .set(auth(runner))
      .send({ exitStatus, tokensIn: 120, tokensOut: 30, costUsd: 0.0123 });

  beforeAll(async () => {
    await resetDatabase(dbUrl ?? '');
    db = createPrismaClient(dbUrl ?? '');
    pm = await pmBearer(db, JWT);
    runner = await serviceBearer(db, 'runner');
    reporter = await serviceBearer(db, 'reporter');
    app = await createApp(loadConfig({ ...BASE, REDIS_URL: redisUrl, QUEUE_PREFIX: PREFIX }));
    await app.init();
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  }, 120_000);

  afterAll(async () => {
    sub.disconnect();
    await app?.close();
    await db?.$disconnect();
  });

  it('mở run: ngữ cảnh 5 lớp từ DB (profile, task, dự án), tạo agent_run, audit', async () => {
    const { projectId, taskId } = await startedTask();
    const res = await http().post(`/tasks/${taskId}/runs`).set(auth(runner)).send({}).expect(201);
    const ctx = runContextSchema.parse(res.body);
    expect(ctx.task).toMatchObject({ id: taskId, phase: 'P0', projectName: `Dự án ${seq}` });
    expect(ctx.profile.role).toBe(ctx.task.skill === 'req-clarify' ? 'analyst' : ctx.profile.role);
    expect(ctx.profile.maxTurns).toBeGreaterThan(0);
    expect(ctx).toMatchObject({ rework: false, attempt: 1, feedback: '' });

    const run = await db.agentRun.findUniqueOrThrow({ where: { id: ctx.runId } });
    expect(run).toMatchObject({ taskId, model: ctx.profile.model, gitBranch: `agent/${taskId}` });
    expect(run.endedAt).toBeNull();
    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: 'run.open', entityId: ctx.runId },
    });
    expect(audit.projectId).toBe(projectId);
    expect(audit.actor).toMatch(/^runner:/);
  });

  it('SKL-04: gửi gate của các phase trước (P0 không có; P1 thấy G1 đã duyệt kèm ngày)', async () => {
    const { projectId, taskId } = await startedTask();
    expect(runContextSchema.parse((await openRun2(taskId)).body).gates).toEqual([]);

    const decidedAt = new Date('2026-12-24T08:33:00.000Z');
    const p0 = await db.phase.findFirstOrThrow({ where: { projectId, code: 'P0' } });
    const p1 = await db.phase.findFirstOrThrow({ where: { projectId, code: 'P1' } });
    await db.gate.update({ where: { phaseId: p0.id }, data: { status: 'approved', decidedAt } });
    await db.task.update({ where: { id: taskId }, data: { phaseId: p1.id } });
    const ctx = runContextSchema.parse((await openRun2(taskId)).body);
    expect(ctx.task.phase).toBe('P1');
    expect(ctx.gates).toEqual([
      { code: 'G1', status: 'approved', decidedAt: decidedAt.toISOString() },
    ]);
  });

  it('chưa có agent_profile cho vai trò → tạo từ giá trị mặc định', async () => {
    const { taskId } = await startedTask();
    const task = await db.task.findUniqueOrThrow({ where: { id: taskId } });
    await db.agentProfile.deleteMany({ where: { role: task.agentRole, runs: { none: {} } } });
    const { runId } = await openRun(taskId);
    expect(runId).toBeTruthy();
    expect(await db.agentProfile.count({ where: { role: task.agentRole } })).toBe(1);
  });

  it('mở run lần nữa (runner chết giữa chừng) → run cũ đóng với failed', async () => {
    const { taskId } = await startedTask();
    const a = await openRun(taskId);
    const b = await openRun(taskId);
    expect(b.runId).not.toBe(a.runId);
    const old = await db.agentRun.findUniqueOrThrow({ where: { id: a.runId } });
    expect(old.exitStatus).toBe('failed');
    expect(old.endedAt).not.toBeNull();
  });

  it('mở run: task chưa running → 409; PM → 403; không có task → 404; id sai → 400', async () => {
    const { taskId } = await startedTask(false);
    await http().post(`/tasks/${taskId}/runs`).set(auth(runner)).send({}).expect(409);
    await http().post(`/tasks/${taskId}/runs`).set(auth(pm)).send({}).expect(403);
    await http().post(`/tasks/${randomUUID()}/runs`).set(auth(runner)).send({}).expect(404);
    await http().post('/tasks/x/runs').set(auth(runner)).send({}).expect(400);
  });

  it('DoD: log realtime qua SSE (< 2 giây), phát lại log cũ, kết thúc khi run đóng', async () => {
    const { taskId } = await startedTask();
    const { runId } = await openRun(taskId);
    await post(runId, [ev(0, 'cũ 0', 'init'), ev(1, 'cũ 1')]).expect(200);

    const sse = await openSse(`${base}/runs/${runId}/stream`, pm);
    expect(sse.res.status).toBe(200);
    expect(sse.res.headers.get('content-type')).toContain('text/event-stream');
    await sse.waitFor((m) => m.length >= 2);
    expect(sse.messages.map((m) => m.id)).toEqual(['0', '1']);
    expect(JSON.parse(sse.messages[0]?.data ?? '{}')).toMatchObject({ kind: 'init', text: 'cũ 0' });

    const sentAt = Date.now();
    const r = await post(runId, [ev(2, 'mới 2'), ev(3, 'mới 3', 'tool_use')]).expect(200);
    expect(r.body).toEqual({ accepted: 2, cancelRequested: false });
    await sse.waitFor((m) => m.length >= 4);
    expect(sse.messages.map((m) => m.id)).toEqual(['0', '1', '2', '3']);
    expect((sse.messages[3]?.at ?? Infinity) - sentAt).toBeLessThan(2000);

    await finish(runId).expect(200);
    await sse.waitFor((m) => m.some((x) => x.event === 'end'));
    expect(JSON.parse(sse.messages.at(-1)?.data ?? '{}')).toMatchObject({ exitStatus: 'success' });
    await sse.waitFor(() => sse.isEnded());
    sse.close();

    // Run đã đóng: SSE chỉ phát lại rồi kết thúc; Last-Event-ID bỏ qua phần đã nhận
    const again = await openSse(`${base}/runs/${runId}/stream`, pm, '1');
    await again.waitFor(() => again.isEnded());
    expect(again.messages.map((m) => m.id ?? m.event)).toEqual(['2', '3', 'end']);
  });

  it('events: gửi lại cùng seq không nhân đôi; GET /runs/:id/events cho PM và reporter', async () => {
    const { taskId } = await startedTask();
    const { runId } = await openRun(taskId);
    await post(runId, [ev(0, 'a'), ev(1, 'b')]).expect(200);
    const dup = await post(runId, [ev(1, 'b'), ev(2, 'c')]).expect(200);
    expect(dup.body.accepted).toBe(1);
    const list = await http().get(`/runs/${runId}/events?after=0`).set(auth(reporter)).expect(200);
    expect((list.body as Array<{ seq: number; text: string }>).map((e) => [e.seq, e.text])).toEqual(
      [
        [1, 'b'],
        [2, 'c'],
      ],
    );
    const all = await http().get(`/runs/${runId}/events`).set(auth(pm)).expect(200);
    expect(all.body).toHaveLength(3);
    await http().get(`/runs/${runId}/events?after=-1`).set(auth(pm)).expect(400);
  });

  it('events: dữ liệu sai → 400; PM gửi → 403; run không có → 404; run đã đóng → 409', async () => {
    const { taskId } = await startedTask();
    const { runId } = await openRun(taskId);
    await post(runId, []).expect(400);
    await post(runId, [{ ...ev(0, 'x'), kind: 'nope' }]).expect(400);
    await http()
      .post(`/runs/${runId}/events`)
      .set(auth(pm))
      .send({ events: [ev(0, 'x')] })
      .expect(403);
    await post(randomUUID(), [ev(0, 'x')]).expect(404);
    await finish(runId).expect(200);
    await post(runId, [ev(0, 'x')]).expect(409);
  });

  it('finish: ghi kết quả vào agent_run; đóng lần 2 → 409; GET /runs/:id', async () => {
    const { taskId } = await startedTask();
    const { runId } = await openRun(taskId);
    await finish(runId, 'timeout').expect(200);
    const run = await db.agentRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run).toMatchObject({ exitStatus: 'timeout', tokensIn: 120, tokensOut: 30 });
    expect(run.costUsd.toString()).toBe('0.0123');
    expect(run.endedAt).not.toBeNull();
    await finish(runId).expect(409);
    await http()
      .post(`/runs/${runId}/finish`)
      .set(auth(runner))
      .send({ exitStatus: 'done' })
      .expect(400);
    const got = await http().get(`/runs/${runId}`).set(auth(reporter)).expect(200);
    expect(got.body).toMatchObject({
      id: runId,
      taskId,
      exitStatus: 'timeout',
      tokensIn: 120,
      costUsd: '0.0123',
      cancelRequested: false,
    });
    await http().get(`/runs/${randomUUID()}`).set(auth(pm)).expect(404);
  });

  it('cancel từ PM: phát lệnh qua Redis, events báo cancelRequested, task fail(cancelled) → block ngay', async () => {
    const { taskId } = await startedTask();
    const { runId } = await openRun(taskId);
    const got: string[] = [];
    await sub.subscribe(runChannels(PREFIX).cancel);
    sub.on('message', (_c, m) => got.push(m));

    await http().post(`/runs/${runId}/cancel`).set(auth(runner)).send({}).expect(403);
    await http().post(`/runs/${runId}/cancel`).set(auth(pm)).send({}).expect(202);
    await http().post(`/runs/${runId}/cancel`).set(auth(pm)).send({}).expect(202); // lặp lại vẫn được
    const until = Date.now() + 2000;
    while (got.length === 0 && Date.now() < until) await sleep(20);
    expect(JSON.parse(got[0] ?? '{}')).toEqual({ runId, taskId });
    await sub.unsubscribe();

    const r = await post(runId, [ev(0, 'đang dừng')]).expect(200);
    expect(r.body.cancelRequested).toBe(true);
    expect(await db.auditLog.count({ where: { action: 'run.cancel', entityId: runId } })).toBe(2);

    await finish(runId, 'cancelled').expect(200);
    await http()
      .post(`/tasks/${taskId}/transitions`)
      .set(auth(runner))
      .send({ event: 'fail', reason: 'cancelled' })
      .expect(200);
    const end = Date.now() + 3000;
    let status = '';
    while (Date.now() < end) {
      status = (await db.task.findUniqueOrThrow({ where: { id: taskId } })).status;
      if (status === 'blocked') break;
      await sleep(50);
    }
    expect(status).toBe('blocked');
    await http().post(`/runs/${runId}/cancel`).set(auth(pm)).send({}).expect(409);
    await http().post(`/runs/${randomUUID()}/cancel`).set(auth(pm)).send({}).expect(404);
  });

  it('SSE: reporter không xem được (chỉ PM); run không có → 404', async () => {
    const { taskId } = await startedTask();
    const { runId } = await openRun(taskId);
    const a = await openSse(`${base}/runs/${runId}/stream`, reporter);
    expect(a.res.status).toBe(403);
    const b = await openSse(`${base}/runs/${randomUUID()}/stream`, pm);
    expect(b.res.status).toBe(404);
  });
});

describe.skipIf(!dbUrl)('RUN-03 · không có Redis', () => {
  let app: INestApplication;
  let db: PrismaClient;

  beforeAll(async () => {
    db = createPrismaClient(dbUrl ?? '');
    app = await createApp(loadConfig(BASE));
    await app.init();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  it('vẫn lưu log và cancel; SSE → 503', async () => {
    const pm = await pmBearer(db, JWT);
    const runner = await serviceBearer(db, 'runner');
    const http = () => request(app.getHttpServer());
    const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
    const p = (
      await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code: `NR-${Date.now() % 100000}`, name: 'No redis' })
        .expect(201)
    ).body as { id: string };
    const [t] = await db.task.findMany({ where: { phase: { projectId: p.id } } });
    await http()
      .post(`/tasks/${t?.id}/transitions`)
      .set(auth(runner))
      .send({ event: 'start' })
      .expect(200);
    const { runId } = (
      await http().post(`/tasks/${t?.id}/runs`).set(auth(runner)).send({}).expect(201)
    ).body as { runId: string };
    await http()
      .post(`/runs/${runId}/events`)
      .set(auth(runner))
      .send({ events: [{ seq: 0, at: new Date().toISOString(), kind: 'text', text: 'x' }] })
      .expect(200);
    await http().post(`/runs/${runId}/cancel`).set(auth(pm)).send({}).expect(202);
    await http().get(`/runs/${runId}/stream`).set(auth(pm)).expect(503);
  });
});
