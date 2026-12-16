/**
 * E2E GH-03: tạo dự án → repo GitHub sinh từ template, có labels, CODEOWNERS, protection.
 * DoD: "Tạo dự án trên Console → repo mới đủ cấu trúc" (GitHub giả ở đây; smoke thật xem runbook).
 */
import type { INestApplication } from '@nestjs/common';
import {
  GitHubAppError,
  RepoConflictError,
  type RepoBootstrapInput,
  type RepoBootstrapper,
  type RepoBootstrapResult,
} from '@agentic-pm/github-app';
import { PROJECT_LABELS } from '@agentic-pm/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { loadConfig } from '../config/config.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createPrismaClient } from '../db/prisma.js';
import { resetDatabase } from '../db/reset.js';
import { pmBearer, serviceBearer } from '../test/helpers.js';

const url = process.env['DATABASE_URL'];
const JWT = 'repo-bootstrap-e2e-secret-'.repeat(2);
const BASE = {
  DATABASE_URL: url,
  LOG_LEVEL: 'silent',
  JWT_SECRET: JWT,
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
  GITHUB_ORG: 'mannguyen-org',
  GITHUB_TEMPLATE_REPO: 'project-template',
  GITHUB_PM_LOGIN: 'pm-login',
};

/** GitHub giả: ghi lại input, kết quả điều khiển được từng lần. */
class FakeBootstrapper implements RepoBootstrapper {
  readonly calls: RepoBootstrapInput[] = [];
  mode: 'ok' | 'adopt' | 'free' | 'down' | 'conflict' = 'ok';
  bootstrap(input: RepoBootstrapInput): Promise<RepoBootstrapResult> {
    this.calls.push(input);
    const repoUrl = `https://github.com/mannguyen-org/${input.name}`;
    switch (this.mode) {
      case 'down':
        return Promise.reject(new GitHubAppError('GitHub POST generate → 502: bad gateway', 502));
      case 'conflict':
        return Promise.reject(new RepoConflictError(`Repo ${input.name} đã có, không từ template`));
      case 'free':
        return Promise.resolve({
          repoUrl,
          created: true,
          defaultBranch: 'main',
          warnings: ['Không đặt được branch protection (403): gói Free'],
        });
      default:
        return Promise.resolve({
          repoUrl,
          created: this.mode === 'ok',
          defaultBranch: 'main',
          warnings: [],
        });
    }
  }
}

describe.skipIf(!url)('GH-03 · bootstrap repo dự án', () => {
  let app: INestApplication;
  let db: PrismaClient;
  const gh = new FakeBootstrapper();
  let pm = '';
  let runner = '';
  let seq = 0;
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const create = (body: Record<string, unknown> = {}) =>
    http()
      .post('/projects')
      .set(auth(pm))
      .send({ code: `SHOP-${++seq}`, name: `Cửa hàng ${seq}`, ...body });

  beforeAll(async () => {
    await resetDatabase(url ?? '');
    db = createPrismaClient(url ?? '');
    pm = await pmBearer(db, JWT);
    runner = await serviceBearer(db, 'runner');
    app = await createApp(loadConfig(BASE), { repoBootstrapper: gh });
    await app.init();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  it('DoD: tạo dự án → repo sinh từ template, tên = code viết thường, labels + CODEOWNERS, repo_url', async () => {
    gh.mode = 'ok';
    gh.calls.length = 0;
    const res = await create().expect(201);
    expect(res.body.repoUrl).toBe(`https://github.com/mannguyen-org/shop-${seq}`);
    expect(res.body.repoBootstrap).toEqual({ status: 'created', warnings: [], error: null });
    expect(gh.calls).toEqual([
      {
        name: `shop-${seq}`,
        description: `SHOP-${seq} · Cửa hàng ${seq}`,
        codeowners: '# Sinh bởi Agentic PM (GH-03). PM duyệt mọi thay đổi.\n* @pm-login\n',
        labels: PROJECT_LABELS,
        requiredCheck: 'ci',
      },
    ]);
    const row = await db.project.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.repoUrl).toBe(`https://github.com/mannguyen-org/shop-${seq}`);
    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: 'project.repo_bootstrap', entityId: res.body.id },
    });
    expect(audit.payload).toEqual({
      repo: `shop-${seq}`,
      repoUrl: `https://github.com/mannguyen-org/shop-${seq}`,
      created: true,
      warnings: [],
    });
  });

  it('gói Free: protection 403 → dự án + repo vẫn tạo, cảnh báo trả về và vào audit', async () => {
    gh.mode = 'free';
    const res = await create().expect(201);
    expect(res.body.repoBootstrap.status).toBe('created');
    expect(res.body.repoBootstrap.warnings[0]).toMatch(/branch protection/);
    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: 'project.repo_bootstrap', entityId: res.body.id },
    });
    expect(audit.payload).toMatchObject({ warnings: [expect.stringMatching(/403/)] });
  });

  it('GitHub lỗi → dự án vẫn tạo (repo_url null, status failed); gọi lại POST /projects/:id/repo thì xong', async () => {
    gh.mode = 'down';
    const res = await create().expect(201);
    expect(res.body.repoUrl).toBeNull();
    expect(res.body.repoBootstrap).toMatchObject({ status: 'failed' });
    expect(res.body.repoBootstrap.error).toMatch(/502/);
    const failed = await db.auditLog.findFirstOrThrow({
      where: { action: 'project.repo_bootstrap_failed', entityId: res.body.id },
    });
    expect(failed.payload).toMatchObject({ repo: `shop-${seq}`, status: 502 });

    gh.mode = 'down';
    await http().post(`/projects/${res.body.id}/repo`).set(auth(pm)).expect(502);

    gh.mode = 'adopt';
    const retry = await http().post(`/projects/${res.body.id}/repo`).set(auth(pm)).expect(200);
    expect(retry.body.repoUrl).toBe(`https://github.com/mannguyen-org/shop-${seq}`);
    expect(retry.body.repoBootstrap).toEqual({ status: 'adopted', warnings: [], error: null });
  });

  it('đã có repo_url → gọi lại không đụng GitHub (idempotent)', async () => {
    gh.mode = 'ok';
    const res = await create().expect(201);
    const before = gh.calls.length;
    const again = await http().post(`/projects/${res.body.id}/repo`).set(auth(pm)).expect(200);
    expect(again.body.repoBootstrap).toEqual({ status: 'exists', warnings: [], error: null });
    expect(again.body.repoUrl).toBe(res.body.repoUrl);
    expect(gh.calls.length).toBe(before);
  });

  it('repo trùng tên không từ template → 409, repo_url giữ null', async () => {
    gh.mode = 'down';
    const res = await create().expect(201);
    gh.mode = 'conflict';
    await http().post(`/projects/${res.body.id}/repo`).set(auth(pm)).expect(409);
    const row = await db.project.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.repoUrl).toBeNull();
  });

  it('bootstrapRepo: false → không tạo repo', async () => {
    const before = gh.calls.length;
    const res = await create({ bootstrapRepo: false }).expect(201);
    expect(res.body.repoBootstrap).toEqual({ status: 'skipped', warnings: [], error: null });
    expect(gh.calls.length).toBe(before);
  });

  it('chỉ PM gọi được; dự án không tồn tại → 404', async () => {
    gh.mode = 'down';
    const res = await create().expect(201);
    await http().post(`/projects/${res.body.id}/repo`).set(auth(runner)).expect(403);
    await http()
      .post('/projects/00000000-0000-4000-8000-000000000000/repo')
      .set(auth(pm))
      .expect(404);
  });

  it('chưa cấu hình template → tạo dự án bỏ qua repo (skipped + lý do), endpoint 503', async () => {
    const cfg = loadConfig({ ...BASE, GITHUB_TEMPLATE_REPO: '' });
    const bare = await createApp(cfg, {});
    await bare.init();
    try {
      const res = await request(bare.getHttpServer())
        .post('/projects')
        .set(auth(pm))
        .send({ code: 'BARE-1', name: 'Bare' })
        .expect(201);
      expect(res.body.repoBootstrap.status).toBe('skipped');
      expect(res.body.repoBootstrap.warnings[0]).toMatch(/GITHUB_TEMPLATE_REPO/);
      await request(bare.getHttpServer())
        .post(`/projects/${res.body.id}/repo`)
        .set(auth(pm))
        .expect(503);
    } finally {
      await bare.close();
    }
  });
});
