/**
 * E2E QA-02 (KPI pilot) trên Postgres thật: GET /projects/:id/metrics đọc review, domain event
 * chuyển trạng thái và agent run của đúng một dự án.
 */
import type { PilotMetrics } from '@agentic-pm/shared';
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
const JWT = 'metrics-e2e-secret-'.repeat(3);
const CONFIG = {
  DATABASE_URL: url,
  LOG_LEVEL: 'silent',
  JWT_SECRET: JWT,
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64'),
};
const H = 3_600_000;
const T0 = Date.now() - 48 * H;
const at = (h: number) => new Date(T0 + h * H);

describe.skipIf(!url)('QA-02 · GET /projects/:id/metrics', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let pm = '';
  let reporter = '';
  let runner = '';
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  const project = async (code: string) =>
    (
      (
        await http()
          .post('/projects')
          .set(auth(pm))
          .send({ code, name: `Dự án ${code}`, startFirstPhase: false })
          .expect(201)
      ).body as { id: string }
    ).id;

  const task = async (projectId: string, phase: 'P0' | 'P1', title: string) => {
    const p = await db.phase.findFirstOrThrow({ where: { projectId, code: phase } });
    return (
      await db.task.create({
        data: {
          phaseId: p.id,
          title,
          agentRole: 'analyst',
          skill: 'req-clarify',
          status: 'approved',
        },
      })
    ).id;
  };

  const move = (projectId: string, taskId: string, from: string, to: string, h: number) =>
    db.domainEvent.create({
      data: {
        type: 'task.test',
        aggregateType: 'task',
        aggregateId: taskId,
        projectId,
        payload: { from, to },
        actor: 'test',
        createdAt: at(h),
      },
    });

  let pilot = '';
  let other = '';

  beforeAll(async () => {
    await resetDatabase(url ?? '');
    db = createPrismaClient(url ?? '');
    await seed(db);
    app = await createApp(loadConfig(CONFIG));
    await app.init();
    pm = await pmBearer(db, JWT);
    reporter = await serviceBearer(db, 'reporter');
    runner = await serviceBearer(db, 'runner');

    pilot = await project('PILOT');
    other = await project('KHAC');
    const t1 = await task(pilot, 'P0', 'Phân tích yêu cầu');
    const t2 = await task(pilot, 'P1', 'Viết PRD');
    const tOther = await task(other, 'P0', 'Task dự án khác');

    // t1: duyệt ngay sau 3 giờ chờ. t2: yêu cầu sửa (chờ 20 giờ), lần 2 còn đang chờ.
    await move(pilot, t1, 'running', 'awaiting_review', 0);
    await move(pilot, t1, 'awaiting_review', 'approved', 3);
    await move(pilot, t2, 'running', 'awaiting_review', 4);
    await move(pilot, t2, 'awaiting_review', 'changes_requested', 24);
    await move(pilot, t2, 'running', 'awaiting_review', 30);
    await db.review.createMany({
      data: [
        { taskId: t1, decision: 'approve', reviewer: 'pm', decidedAt: at(3) },
        { taskId: t2, decision: 'changes', reviewer: 'pm', decidedAt: at(24) },
        { taskId: tOther, decision: 'reject', reviewer: 'pm', decidedAt: at(5) },
      ],
    });
    const profile = await db.agentProfile.findFirstOrThrow();
    const run = (taskId: string, costUsd: number, exitStatus: 'success' | 'failed') =>
      db.agentRun.create({
        data: { taskId, costUsd, exitStatus, model: 'm', agentProfileId: profile.id },
      });
    await run(t1, 1.5, 'success');
    await run(t2, 0.75, 'failed');
    await run(t2, 2, 'success');
    await run(tOther, 9, 'success');
  });

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  it('PM đọc KPI của đúng dự án; dự án khác không lẫn vào', async () => {
    const res = await http().get(`/projects/${pilot}/metrics`).set(auth(pm)).expect(200);
    const m = res.body as PilotMetrics;
    expect(m.firstPass).toEqual({ decided: 2, firstTime: 1, rate: 0.5, meetsTarget: false });
    expect(m.reviewWait).toMatchObject({
      decided: 2,
      medianHours: 11.5,
      maxHours: 20,
      overTarget: 1,
      pending: 1,
      meetsTarget: true,
    });
    expect(m.reviewWait.oldestPendingHours).toBeGreaterThanOrEqual(17.9);
    expect(m.cost).toEqual({
      totalUsd: 4.25,
      runs: 3,
      failedRuns: 1,
      byPhase: [
        { phase: 'P0', usd: 1.5, runs: 1 },
        { phase: 'P1', usd: 2.75, runs: 2 },
      ],
    });
  });

  it('reporter được đọc; runner bị chặn; dự án không có → 404', async () => {
    await http().get(`/projects/${pilot}/metrics`).set(auth(reporter)).expect(200);
    await http().get(`/projects/${pilot}/metrics`).set(auth(runner)).expect(403);
    await http()
      .get('/projects/00000000-0000-7000-8000-000000000000/metrics')
      .set(auth(pm))
      .expect(404);
  });
});
