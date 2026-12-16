/**
 * E2E SKL-02: mở run → ngữ cảnh kèm file yêu cầu đã upload (URL GET ký sẵn) và Q&A của dự án,
 * để runner đặt vào docs/requirements/ trước khi agent chạy.
 */
import type { INestApplication } from '@nestjs/common';
import { runContextSchema } from '@agentic-pm/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { loadConfig } from '../config/config.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createPrismaClient } from '../db/prisma.js';
import { resetDatabase } from '../db/reset.js';
import { FakeStorage, pmBearer, serviceBearer } from '../test/helpers.js';

const url = process.env['DATABASE_URL'];
const JWT = 'run-inputs-e2e-secret-'.repeat(2);
const CONFIG = {
  DATABASE_URL: url,
  LOG_LEVEL: 'silent',
  JWT_SECRET: JWT,
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 4).toString('base64'),
};
const SHA = 'c'.repeat(64);

describe.skipIf(!url)('SKL-02 · ngữ cảnh run kèm file yêu cầu + Q&A', () => {
  let app: INestApplication;
  let bare: INestApplication;
  let db: PrismaClient;
  const storage = new FakeStorage();
  let pm = '';
  let runner = '';
  let seq = 0;
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  /** Dự án + task P0 đang chạy. */
  const startedTask = async (a: INestApplication) => {
    const p = (
      await request(a.getHttpServer())
        .post('/projects')
        .set(auth(pm))
        .send({ code: `RI-${++seq}`, name: `Inputs ${seq}` })
        .expect(201)
    ).body as { id: string };
    const [t] = await db.task.findMany({ where: { phase: { projectId: p.id } } });
    const taskId = t?.id ?? '';
    await request(a.getHttpServer())
      .post(`/tasks/${taskId}/transitions`)
      .set(auth(runner))
      .send({ event: 'start' })
      .expect(200);
    return { projectId: p.id, taskId };
  };
  const open = async (a: INestApplication, taskId: string) =>
    runContextSchema.parse(
      (
        await request(a.getHttpServer())
          .post(`/tasks/${taskId}/runs`)
          .set(auth(runner))
          .send({})
          .expect(201)
      ).body,
    );
  const addFile = (projectId: string, filename: string, status: 'uploaded' | 'pending') =>
    db.requirementFile.create({
      data: {
        projectId,
        filename,
        contentType: 'application/pdf',
        size: 1234,
        objectKey: `projects/${projectId}/requirements/${filename}-${++seq}`,
        sha256: status === 'uploaded' ? SHA : null,
        status,
        uploadedAt: status === 'uploaded' ? new Date() : null,
      },
    });

  beforeAll(async () => {
    await resetDatabase(url ?? '');
    db = createPrismaClient(url ?? '');
    pm = await pmBearer(db, JWT);
    runner = await serviceBearer(db, 'runner');
    app = await createApp(loadConfig(CONFIG), { storage });
    await app.init();
    bare = await createApp(loadConfig(CONFIG), {});
    await bare.init();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await bare?.close();
    await db?.$disconnect();
  });

  it('file đã upload (bỏ file pending) + mọi câu hỏi của dự án; tên file an toàn, URL ký sẵn', async () => {
    const { projectId, taskId } = await startedTask(app);
    const f1 = await addFile(projectId, 'Yêu cầu hệ thống.pdf', 'uploaded');
    const f2 = await addFile(projectId, 'yeu cau he thong.PDF', 'uploaded');
    await addFile(projectId, 'chua-xong.pdf', 'pending');
    const q1 = await db.question.create({
      data: { projectId, text: 'Cổng thanh toán?', blocking: true, status: 'sent' },
    });
    const q2 = await db.question.create({
      data: {
        projectId,
        text: 'Số người dùng?',
        status: 'answered',
        answer: 'Khoảng 500',
        answeredAt: new Date(),
      },
    });

    const ctx = await open(app, taskId);
    expect(ctx.inputs.requirementFiles).toEqual([
      {
        id: f1.id,
        filename: 'Yêu cầu hệ thống.pdf',
        path: 'yeu-cau-he-thong.pdf',
        contentType: 'application/pdf',
        size: 1234,
        sha256: SHA,
        url: expect.stringContaining(`fake-s3.test/b/${f1.objectKey}`),
      },
      expect.objectContaining({ id: f2.id, path: `yeu-cau-he-thong-${f2.id.slice(0, 8)}.pdf` }),
    ]);
    expect(ctx.inputs.requirementFiles[0]?.url).toContain('exp=900');
    expect(ctx.inputs.questions).toEqual([
      { id: q1.id, text: 'Cổng thanh toán?', blocking: true, status: 'sent', answer: null },
      {
        id: q2.id,
        text: 'Số người dùng?',
        blocking: false,
        status: 'answered',
        answer: 'Khoảng 500',
      },
    ]);
    // Audit run.open ghi số file/câu hỏi, không ghi URL ký sẵn
    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: 'run.open', entityId: ctx.runId },
    });
    expect(audit.payload).toMatchObject({ inputs: { requirementFiles: 2, questions: 2 } });
    expect(JSON.stringify(audit.payload)).not.toContain('fake-s3');
  });

  it('dự án không có gì → inputs rỗng', async () => {
    const { taskId } = await startedTask(app);
    const ctx = await open(app, taskId);
    expect(ctx.inputs).toEqual({ requirementFiles: [], questions: [] });
  });

  it('chưa cấu hình kho file mà dự án có file → vẫn mở run, Q&A vẫn có, ghi chú cho log', async () => {
    const { projectId, taskId } = await startedTask(bare);
    await addFile(projectId, 'brief.pdf', 'uploaded');
    await db.question.create({ data: { projectId, text: 'Q?' } });
    const ctx = await open(bare, taskId);
    expect(ctx.inputs.requirementFiles).toEqual([]);
    expect(ctx.inputs.questions).toHaveLength(1);
    expect(ctx.notes.join('\n')).toMatch(/kho file.*1 file yêu cầu/);
  });
});
