/**
 * E2E trang danh sách dự án: GET /projects trả thêm tiến độ, việc chờ PM, chi phí agent.
 * Mọi con số so với dữ liệu seed trực tiếp vào DB.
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
const JWT = 'projects-list-e2e-secret-'.repeat(2);
const CONFIG = {
  DATABASE_URL: url,
  LOG_LEVEL: 'silent',
  JWT_SECRET: JWT,
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
};

interface Row {
  id: string;
  code: string;
  status: string;
  currentPhase: string;
  progress: number;
  pendingGates: number;
  pendingReviews: number;
  openBlockingQuestions: number;
  costUsd: number;
}

describe.skipIf(!url)('Danh sách dự án · GET /projects', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let pm = '';
  let reporter = '';
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    await resetDatabase(url ?? '');
    db = createPrismaClient(url ?? '');
    await seed(db);
    pm = await pmBearer(db, JWT);
    reporter = await serviceBearer(db, 'reporter');
    app = await createApp(loadConfig(CONFIG));
    await app.init();

    for (const code of ['LIST-A', 'LIST-B', 'LIST-C']) {
      const res = await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code, name: `Dự án ${code}` })
        .expect(201);
      ids[code] = (res.body as { id: string }).id;
    }
    const phases = (projectId: string) =>
      db.phase.findMany({ where: { projectId }, orderBy: { code: 'asc' } });

    // A: P0, P1 approved; P2 chờ gate; 2 task ở P2: 1 approved, 1 chờ duyệt → (2 + 1/2)/8 = 31%.
    const a = await phases(ids['LIST-A'] ?? '');
    for (const p of a.slice(0, 2))
      await db.phase.update({ where: { id: p.id }, data: { status: 'approved' } });
    const p2 = a[2];
    if (!p2) throw new Error('thiếu P2');
    await db.phase.update({ where: { id: p2.id }, data: { status: 'awaiting_gate' } });
    await db.project.update({ where: { id: ids['LIST-A'] }, data: { currentPhase: 'P2' } });
    await db.task.deleteMany({ where: { phase: { projectId: ids['LIST-A'] } } });
    const task = (status: 'approved' | 'awaiting_review') =>
      db.task.create({
        data: { phaseId: p2.id, title: status, agentRole: 'developer', skill: 'x', status },
      });
    const t1 = await task('approved');
    await task('awaiting_review');

    // Chi phí: 2 run của A ($1.25 + $0.5); B không có run.
    const profile = await db.agentProfile.findUniqueOrThrow({ where: { role: 'developer' } });
    for (const costUsd of [1.25, 0.5])
      await db.agentRun.create({
        data: { taskId: t1.id, agentProfileId: profile.id, model: 'm', costUsd },
      });

    // C đã xong.
    await db.project.update({ where: { id: ids['LIST-C'] }, data: { status: 'done' } });
  });

  afterAll(async () => {
    await app.close();
    await db.$disconnect();
  });

  it('mỗi dự án có tiến độ, số việc chờ PM, câu hỏi blocking và tổng chi phí agent', async () => {
    const res = await http().get('/projects').set(auth(pm)).expect(200);
    const rows = res.body as Row[];
    const by = (code: string) => rows.find((r) => r.code === code);
    expect(by('LIST-A')).toMatchObject({
      currentPhase: 'P2',
      progress: 31,
      pendingGates: 1,
      pendingReviews: 1,
      costUsd: 1.75,
    });
    expect(by('LIST-B')).toMatchObject({
      progress: 0,
      pendingGates: 0,
      pendingReviews: 0,
      costUsd: 0,
    });
    expect(by('LIST-C')).toMatchObject({ status: 'done', progress: 100 });
  });

  it('lọc status vẫn đúng; reporter được đọc', async () => {
    const res = await http().get('/projects?status=done').set(auth(reporter)).expect(200);
    expect((res.body as Row[]).map((r) => r.code)).toEqual(['LIST-C']);
  });
});
