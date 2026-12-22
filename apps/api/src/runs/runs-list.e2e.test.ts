/**
 * E2E UI-06: danh sách run cho màn Agent Runs (Postgres thật).
 *  GET /runs?projectId=&status=&before=&limit=  mới nhất trước, kèm dự án, task, agent, skill, chi phí.
 */
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { loadConfig } from '../config/config.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createPrismaClient } from '../db/prisma.js';
import { resetDatabase } from '../db/reset.js';
import { seed } from '../db/seed.js';
import { pmBearer, serviceBearer } from '../test/helpers.js';

const url = process.env['DATABASE_URL'];
const JWT = 'runs-list-e2e-secret-'.repeat(3);
const BASE = {
  DATABASE_URL: url,
  LOG_LEVEL: 'silent',
  JWT_SECRET: JWT,
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 8).toString('base64'),
};

interface Item {
  id: string;
  status: string;
  exitStatus: string | null;
  startedAt: string;
  endedAt: string | null;
  cancelRequested: boolean;
  model: string;
  agentRole: string;
  skillVersion: string | null;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  prUrl: string | null;
  task: { id: string; title: string; status: string; attempt: number };
  project: { id: string; code: string };
}
interface Page {
  runs: Item[];
  next: string | null;
}

describe.skipIf(!url)('UI-06 · danh sách run', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let pm = '';
  let reporter = '';
  let runner = '';
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const ids: Record<string, string> = {};
  let projA = '';
  let projB = '';

  const project = async (code: string) =>
    (
      (
        await http()
          .post('/projects')
          .set(auth(pm))
          .send({ code, name: code, bootstrapRepo: false })
          .expect(201)
      ).body as { id: string }
    ).id;

  beforeAll(async () => {
    await resetDatabase(url ?? '');
    db = createPrismaClient(url ?? '');
    await seed(db);
    pm = await pmBearer(db, JWT);
    reporter = await serviceBearer(db, 'reporter');
    runner = await serviceBearer(db, 'runner');
    app = await createApp(loadConfig(BASE));
    await app.init();

    projA = await project('RUNS-A');
    projB = await project('RUNS-B');
    const taskOf = (projectId: string) =>
      db.task.findFirstOrThrow({ where: { phase: { projectId, code: 'P0' } } });
    const tA = await taskOf(projA);
    const tB = await taskOf(projB);
    await db.task.update({ where: { id: tA.id }, data: { status: 'failed', attempt: 2 } });
    const profile = await db.agentProfile.findUniqueOrThrow({ where: { role: 'analyst' } });
    const sv = await db.skillVersion.create({
      data: { skillName: tA.skill, version: '1.2.0', gitSha: 'a'.repeat(40) },
    });
    const at = (h: number) => new Date(Date.UTC(2027, 0, 5, h));
    const mk = async (
      key: string,
      taskId: string,
      h: number,
      extra: Record<string, unknown> = {},
    ) => {
      const r = await db.agentRun.create({
        data: {
          taskId,
          agentProfileId: profile.id,
          model: 'claude-test',
          startedAt: at(h),
          ...extra,
        },
      });
      ids[key] = r.id;
    };
    await mk('ok', tA.id, 1, {
      endedAt: at(2),
      exitStatus: 'success',
      tokensIn: 41_000,
      tokensOut: 9_000,
      costUsd: '0.62',
      skillVersionId: sv.id,
      prUrl: 'https://github.com/o/r/pull/1',
    });
    await mk('timeout', tA.id, 3, { endedAt: at(4), exitStatus: 'timeout' });
    await mk('budget', tB.id, 4, { endedAt: at(5), exitStatus: 'budget_exceeded' });
    await mk('cancelled', tB.id, 5, { endedAt: at(6), exitStatus: 'cancelled' });
    await mk('running', tB.id, 6, { cancelRequestedAt: at(7) });
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  it('mới nhất trước, đủ thông tin cho bảng (dự án, task, agent, skill@version, chi phí)', async () => {
    const res = await http().get('/runs').set(auth(pm)).expect(200);
    const page = res.body as Page;
    expect(page.runs.map((r) => r.id)).toEqual([
      ids['running'],
      ids['cancelled'],
      ids['budget'],
      ids['timeout'],
      ids['ok'],
    ]);
    expect(page.next).toBeNull();
    const ok = page.runs.find((r) => r.id === ids['ok']);
    expect(ok).toMatchObject({
      status: 'success',
      exitStatus: 'success',
      model: 'claude-test',
      agentRole: 'analyst',
      tokensIn: 41_000,
      tokensOut: 9_000,
      costUsd: 0.62,
      prUrl: 'https://github.com/o/r/pull/1',
      cancelRequested: false,
      task: { status: 'failed', attempt: 2 },
      project: { id: projA, code: 'RUNS-A' },
    });
    expect(ok?.skillVersion).toMatch(/@1\.2\.0$/);
    expect(page.runs[0]).toMatchObject({
      status: 'running',
      exitStatus: null,
      endedAt: null,
      cancelRequested: true,
      skillVersion: null,
    });
  });

  it('lọc theo dự án và trạng thái (error = failed/timeout/budget_exceeded)', async () => {
    const list = async (q: string) =>
      ((await http().get(`/runs?${q}`).set(auth(pm)).expect(200)).body as Page).runs.map(
        (r) => r.id,
      );
    expect(await list(`projectId=${projA}`)).toEqual([ids['timeout'], ids['ok']]);
    expect(await list('status=running')).toEqual([ids['running']]);
    expect(await list('status=error')).toEqual([ids['budget'], ids['timeout']]);
    expect(await list('status=cancelled')).toEqual([ids['cancelled']]);
    expect(await list(`status=success&projectId=${projB}`)).toEqual([]);
  });

  it('phân trang bằng con trỏ next', async () => {
    const p1 = (await http().get('/runs?limit=2').set(auth(pm)).expect(200)).body as Page;
    expect(p1.runs.map((r) => r.id)).toEqual([ids['running'], ids['cancelled']]);
    expect(p1.next).toEqual(expect.any(String));
    const p2 = (
      await http()
        .get(`/runs?limit=2&before=${encodeURIComponent(p1.next ?? '')}`)
        .set(auth(pm))
        .expect(200)
    ).body as Page;
    expect(p2.runs.map((r) => r.id)).toEqual([ids['budget'], ids['timeout']]);
    const p3 = (
      await http()
        .get(`/runs?limit=2&before=${encodeURIComponent(p2.next ?? '')}`)
        .set(auth(pm))
        .expect(200)
    ).body as Page;
    expect(p3.runs.map((r) => r.id)).toEqual([ids['ok']]);
    expect(p3.next).toBeNull();
  });

  it('tham số sai → 400; reporter xem được; runner → 403; chưa đăng nhập → 401', async () => {
    await http().get('/runs?status=weird').set(auth(pm)).expect(400);
    await http().get('/runs?projectId=abc').set(auth(pm)).expect(400);
    await http().get('/runs?limit=0').set(auth(pm)).expect(400);
    await http().get('/runs?limit=201').set(auth(pm)).expect(400);
    await http().get('/runs?before=yesterday').set(auth(pm)).expect(400);
    await http().get('/runs').set(auth(reporter)).expect(200);
    await http().get('/runs').set(auth(runner)).expect(403);
    await http().get('/runs').expect(401);
  });
});
