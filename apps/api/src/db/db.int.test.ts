/**
 * Test tích hợp với Postgres thật (DB-01). Cần DATABASE_URL trỏ tới DB local/test:
 * CI dùng service postgres:16, máy dev dùng docker-compose.dev.yml.
 * Thiếu DATABASE_URL thì bỏ qua (máy chưa có Postgres); CI luôn đặt biến này.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENT_PROFILE_DEFAULTS } from '@agentic-pm/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createPrismaClient } from './prisma.js';
import { resetDatabase } from './reset.js';
import { seed } from './seed.js';

const url = process.env['DATABASE_URL'];

describe.skipIf(!url)('DB-01 · schema trên Postgres thật', () => {
  let db: PrismaClient;

  beforeAll(async () => {
    await resetDatabase(url ?? '');
    db = createPrismaClient(url ?? '');
    await seed(db);
    await seed(db);
  }, 120_000);

  afterAll(async () => {
    await db?.$disconnect();
  });

  it('seed idempotent: chạy 2 lần vẫn đúng 11 agent profile', async () => {
    expect(await db.agentProfile.count()).toBe(AGENT_PROFILE_DEFAULTS.length);
    const dev = await db.agentProfile.findUniqueOrThrow({ where: { role: 'developer' } });
    expect(dev.allowedTools).toContain('Bash');
  });

  it('tạo được dự án đủ phase/gate/task, task có phụ thuộc', async () => {
    const customer = await db.customer.create({ data: { name: 'Khách A' } });
    const project = await db.project.create({
      data: {
        code: 'DEMO',
        name: 'Demo',
        customerId: customer.id,
        phases: { create: [{ code: 'P0', gate: { create: { code: 'G1', checklist: [] } } }] },
      },
      include: { phases: { include: { gate: true } } },
    });
    expect(project.status).toBe('active');
    expect(project.currentPhase).toBe('P0');
    const phase = project.phases[0];
    expect(phase?.gate?.status).toBe('open');

    const a = await db.task.create({
      data: {
        phaseId: phase?.id ?? '',
        title: 'Phân tích',
        agentRole: 'analyst',
        skill: 'req-clarify',
      },
    });
    const b = await db.task.create({
      data: {
        phaseId: phase?.id ?? '',
        title: 'Soạn câu hỏi',
        agentRole: 'analyst',
        skill: 'req-clarify',
        dependsOn: { create: [{ dependsOnId: a.id }] },
      },
    });
    expect(b.status).toBe('draft');
    expect(b.priority).toBe('medium');
    const deps = await db.taskDependency.findMany({ where: { taskId: b.id } });
    expect(deps.map((d) => d.dependsOnId)).toEqual([a.id]);
  });

  it('project.code là duy nhất', async () => {
    await expect(db.project.create({ data: { code: 'DEMO', name: 'Trùng' } })).rejects.toThrow();
  });

  it('mỗi dự án chỉ có một phase cho mỗi mã', async () => {
    const p = await db.project.findUniqueOrThrow({ where: { code: 'DEMO' } });
    await expect(db.phase.create({ data: { projectId: p.id, code: 'P0' } })).rejects.toThrow();
  });

  it('task không được phụ thuộc chính nó', async () => {
    const t = await db.task.findFirstOrThrow({ where: { title: 'Phân tích' } });
    await expect(
      db.taskDependency.create({ data: { taskId: t.id, dependsOnId: t.id } }),
    ).rejects.toThrow();
  });

  it('review gắn đúng một trong task hoặc gate', async () => {
    const t = await db.task.findFirstOrThrow({ where: { title: 'Phân tích' } });
    const g = await db.gate.findFirstOrThrow({ where: { code: 'G1' } });
    await expect(
      db.review.create({
        data: { taskId: t.id, gateId: g.id, decision: 'approve', reviewer: 'pm' },
      }),
    ).rejects.toThrow();
    await expect(
      db.review.create({ data: { decision: 'approve', reviewer: 'pm' } }),
    ).rejects.toThrow();
    const ok = await db.review.create({
      data: { taskId: t.id, decision: 'approve', reviewer: 'pm' },
    });
    expect(ok.gateId).toBeNull();
  });

  it('audit_log chỉ ghi thêm: chặn UPDATE và DELETE', async () => {
    const log = await db.auditLog.create({
      data: { actor: 'pm', action: 'project.create', entity: 'project', payload: { code: 'DEMO' } },
    });
    await expect(
      db.auditLog.update({ where: { id: log.id }, data: { action: 'sửa' } }),
    ).rejects.toThrow(/append-only/);
    await expect(db.auditLog.delete({ where: { id: log.id } })).rejects.toThrow(/append-only/);
    expect(await db.auditLog.count()).toBe(1);
  });
});
