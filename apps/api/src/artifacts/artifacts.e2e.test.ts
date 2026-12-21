/**
 * E2E UI-04: danh sách artifact của dự án cho tab Artifacts của Console (Postgres thật).
 * Mỗi đường dẫn chỉ trả bản mới nhất, kèm số version, phase/task sinh ra nó.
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
const JWT = 'artifacts-e2e-secret-'.repeat(3);
const CONFIG = {
  DATABASE_URL: url,
  LOG_LEVEL: 'silent',
  JWT_SECRET: JWT,
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64'),
};

interface ArtifactBody {
  id: string;
  path: string;
  type: string;
  version: number;
  versions: number;
  approved: boolean;
  createdAt: string;
  phase: string | null;
  taskId: string | null;
  taskTitle: string | null;
}

describe.skipIf(!url)('UI-04 · GET /projects/:id/artifacts', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let pm = '';
  let runner = '';
  let projectId = '';
  let otherId = '';
  let taskId = '';
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  beforeAll(async () => {
    await resetDatabase(url ?? '');
    db = createPrismaClient(url ?? '');
    await seed(db);
    pm = await pmBearer(db, JWT);
    runner = await serviceBearer(db, 'runner');
    app = await createApp(loadConfig(CONFIG));
    await app.init();

    const create = async (code: string) =>
      (
        (
          await http()
            .post('/projects')
            .set(auth(pm))
            .send({ code, name: code, bootstrapRepo: false, startFirstPhase: false })
            .expect(201)
        ).body as { id: string }
      ).id;
    projectId = await create('ART-A');
    otherId = await create('ART-B');

    const task = await db.task.findFirstOrThrow({
      where: { phase: { projectId, code: 'P0' } },
    });
    taskId = task.id;
    const profile = await db.agentProfile.findUniqueOrThrow({ where: { role: 'analyst' } });
    const run = await db.agentRun.create({
      data: { taskId, agentProfileId: profile.id, model: 'm' },
    });
    const at = (min: number) => new Date(Date.UTC(2027, 0, 10, 8, min));
    await db.artifact.createMany({
      data: [
        {
          projectId,
          runId: run.id,
          type: 'doc',
          pathOrUri: 'docs/00-intake/analysis.md',
          version: 1,
          checksum: 'a1',
          createdAt: at(1),
        },
        {
          projectId,
          runId: run.id,
          type: 'doc',
          pathOrUri: 'docs/00-intake/analysis.md',
          version: 2,
          checksum: 'a2',
          approved: true,
          createdAt: at(5),
        },
        {
          projectId,
          type: 'diagram',
          pathOrUri: 'docs/02-design/erd.mmd',
          version: 1,
          checksum: 'e1',
          createdAt: at(3),
        },
        {
          projectId: otherId,
          type: 'doc',
          pathOrUri: 'docs/00-intake/analysis.md',
          version: 1,
          checksum: 'x',
          createdAt: at(2),
        },
      ],
    });
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  it('mỗi đường dẫn trả bản mới nhất, kèm số version, phase và task; sắp theo đường dẫn', async () => {
    const body = (await http().get(`/projects/${projectId}/artifacts`).set(auth(pm)).expect(200))
      .body as ArtifactBody[];
    expect(body.map((a) => a.path)).toEqual([
      'docs/00-intake/analysis.md',
      'docs/02-design/erd.mmd',
    ]);
    expect(body[0]).toMatchObject({
      type: 'doc',
      version: 2,
      versions: 2,
      approved: true,
      phase: 'P0',
      taskId,
      createdAt: '2027-01-10T08:05:00.000Z',
    });
    expect(body[0]?.taskTitle).toEqual(expect.any(String));
    expect(body[1]).toMatchObject({
      type: 'diagram',
      version: 1,
      versions: 1,
      approved: false,
      phase: null,
      taskId: null,
      taskTitle: null,
    });
  });

  it('dự án chưa có artifact → mảng rỗng; không có dự án → 404', async () => {
    const empty = await db.project.create({
      data: { code: 'ART-C', name: 'c', currentPhase: 'P0' },
    });
    await http().get(`/projects/${empty.id}/artifacts`).set(auth(pm)).expect(200, []);
    await http()
      .get('/projects/00000000-0000-7000-8000-000000000000/artifacts')
      .set(auth(pm))
      .expect(404);
  });

  it('runner đọc được (dùng cho agent sau này); không có token → 401', async () => {
    await http().get(`/projects/${projectId}/artifacts`).set(auth(runner)).expect(200);
    await http().get(`/projects/${projectId}/artifacts`).expect(401);
  });
});
