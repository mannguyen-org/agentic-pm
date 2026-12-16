/**
 * E2E RUN-02: runner xin quyền truy cập repo của dự án (lựa chọn 1a: chỉ API giữ private key).
 */
import type { INestApplication } from '@nestjs/common';
import type { RepoPermissions, RepoToken, RepoTokenProvider } from '@agentic-pm/github-app';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { loadConfig } from '../config/config.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createPrismaClient } from '../db/prisma.js';
import { resetDatabase } from '../db/reset.js';
import { pmBearer, serviceBearer } from '../test/helpers.js';

const url = process.env['DATABASE_URL'];
const JWT = 'repo-access-e2e-secret-'.repeat(2);
const CONFIG = {
  DATABASE_URL: url,
  LOG_LEVEL: 'silent',
  JWT_SECRET: JWT,
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64'),
  GITHUB_ORG: 'mannguyen-org',
};
const FAKE_TOKEN = 'ghs_fake_installation_token_for_tests';

/** Thay GitHub: ghi lại yêu cầu, trả token giả. */
class FakeTokens implements RepoTokenProvider {
  readonly calls: Array<{ repo: string; permissions: RepoPermissions }> = [];
  getRepoToken(repo: string, permissions: RepoPermissions): Promise<RepoToken> {
    this.calls.push({ repo, permissions });
    return Promise.resolve({
      token: FAKE_TOKEN,
      expiresAt: new Date('2026-12-27T09:00:00Z'),
      repo,
      permissions: { ...permissions, metadata: 'read' },
    });
  }
}

describe.skipIf(!url)('RUN-02 · POST /tasks/:id/repo-access', () => {
  let app: INestApplication;
  let db: PrismaClient;
  const tokens = new FakeTokens();
  let pm = '';
  let runner = '';
  let seq = 0;
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  /** Dự án có repo + task P0 (đã queued). */
  const setup = async (repoUrl: string | null, start = true) => {
    const p = (
      await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code: `RA-${++seq}`, name: 'Repo access' })
        .expect(201)
    ).body as { id: string };
    await db.project.update({ where: { id: p.id }, data: { repoUrl } });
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

  const access = (taskId: string, token = runner) =>
    http().post(`/tasks/${taskId}/repo-access`).set(auth(token)).send({});

  beforeAll(async () => {
    await resetDatabase(url ?? '');
    db = createPrismaClient(url ?? '');
    pm = await pmBearer(db, JWT);
    runner = await serviceBearer(db, 'runner');
    app = await createApp(loadConfig(CONFIG), { repoTokens: tokens });
    await app.init();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  it('DoD: task đang chạy → token đúng 1 repo, quyền contents + pull_requests, branch agent/<task>', async () => {
    const { projectId, taskId } = await setup(
      'https://github.com/mannguyen-org/agentic-pm-sandbox',
    );
    const res = await access(taskId).expect(200);
    expect(res.body).toEqual({
      cloneUrl: 'https://github.com/mannguyen-org/agentic-pm-sandbox.git',
      token: FAKE_TOKEN,
      expiresAt: '2026-12-27T09:00:00.000Z',
      branch: `agent/${taskId}`,
      skills: null,
    });
    expect(tokens.calls.at(-1)).toEqual({
      repo: 'agentic-pm-sandbox',
      permissions: { contents: 'write', pull_requests: 'write' },
    });

    // Audit có dấu vết, không chứa token
    const row = await db.auditLog.findFirstOrThrow({
      where: { action: 'repo.access', entityId: taskId },
    });
    expect(row.actor).toMatch(/^runner:/);
    expect(row.projectId).toBe(projectId);
    expect(row.payload).toMatchObject({ repo: 'mannguyen-org/agentic-pm-sandbox' });
    expect(JSON.stringify(row.payload)).not.toContain(FAKE_TOKEN);
  });

  it('task chưa chạy / dự án chưa có repo / repo ngoài org → 409, không xin token', async () => {
    const before = tokens.calls.length;
    const notRunning = await setup('https://github.com/mannguyen-org/x', false);
    await access(notRunning.taskId).expect(409);
    const noRepo = await setup(null);
    await access(noRepo.taskId).expect(409);
    const foreign = await setup('https://github.com/someone-else/x');
    await access(foreign.taskId).expect(409);
    expect(tokens.calls.length).toBe(before);
  });

  it('chỉ runner: PM → 403; task không tồn tại → 404; id sai → 400', async () => {
    const { taskId } = await setup('https://github.com/mannguyen-org/x');
    await access(taskId, pm).expect(403);
    await access('00000000-0000-7000-8000-000000000000').expect(404);
    await access('khong-phai-uuid').expect(400);
  });

  it('chưa cấu hình GitHub App → 503', async () => {
    const other = await createApp(loadConfig({ ...CONFIG, GITHUB_ORG: '' }));
    await other.init();
    try {
      const { taskId } = await setup('https://github.com/mannguyen-org/x');
      await request(other.getHttpServer())
        .post(`/tasks/${taskId}/repo-access`)
        .set(auth(runner))
        .send({})
        .expect(503);
    } finally {
      await other.close();
    }
  });
});
