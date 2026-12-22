import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import {
  evaluateGate,
  GATE_CHECKLISTS,
  projectProgress,
  type GateMetrics,
} from '@agentic-pm/shared';
import type { Principal } from '../auth/policy.js';
import { writeAudit } from '../common/audit.js';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateProjectInput, UpdateProjectInput } from './dto.js';
import { generatePhaseTasks } from '../workflow/phase-tasks.js';
import { buildProjectLifecycle, type ChecklistItem } from './lifecycle.js';

const SUMMARY_INCLUDE = { customer: { select: { id: true, name: true } } } as const;
const DETAIL_INCLUDE = {
  ...SUMMARY_INCLUDE,
  phases: { orderBy: { code: 'asc' }, include: { gate: true } },
} as const satisfies Prisma.ProjectInclude;

type DetailRow = Prisma.ProjectGetPayload<{ include: typeof DETAIL_INCLUDE }>;
type SummaryRow = Prisma.ProjectGetPayload<{ include: typeof SUMMARY_INCLUDE }>;
const LIST_INCLUDE = {
  ...SUMMARY_INCLUDE,
  phases: { select: { code: true, status: true, tasks: { select: { status: true } } } },
} as const satisfies Prisma.ProjectInclude;

@Injectable()
export class ProjectsService {
  constructor(private readonly prisma: PrismaService) {}

  db(): PrismaClient {
    if (!this.prisma.client) throw new ServiceUnavailableException('Chưa cấu hình database');
    return this.prisma.client;
  }

  /** 404 nếu không có dự án; dùng chung cho questions/requirements. */
  async assertExists(id: string): Promise<void> {
    const n = await this.db().project.count({ where: { id } });
    if (n === 0) throw new NotFoundException('Không tìm thấy dự án');
  }

  /** Tạo dự án + 8 phase + 7 gate + task P0 trong một transaction (API-03, API-05). */
  async create(input: CreateProjectInput, actor: Principal) {
    const plan = buildProjectLifecycle(new Date());
    const id = await this.db().$transaction(async (tx) => {
      let customerId: string | null = null;
      if (input.customerId) {
        const c = await tx.customer.findUnique({ where: { id: input.customerId } });
        if (!c) throw new NotFoundException('Không tìm thấy khách hàng');
        customerId = c.id;
      } else if (input.customer) {
        const c = await tx.customer.create({
          data: {
            name: input.customer.name,
            contactEmail: input.customer.contactEmail ?? null,
            note: input.customer.note ?? null,
          },
        });
        customerId = c.id;
        await writeAudit(tx, actor, 'customer.create', 'customer', c.id, { name: c.name });
      }
      const project = await tx.project.create({
        data: {
          code: input.code,
          name: input.name,
          customerId,
          tokenBudget: input.tokenBudget ?? null,
          techStack: (input.techStack ?? {}) as Prisma.InputJsonObject,
          phases: {
            create: plan.map((p) => ({
              code: p.code,
              status: p.status,
              startedAt: p.startedAt,
              ...(p.gate
                ? {
                    gate: {
                      create: {
                        code: p.gate.code,
                        checklist: p.gate.checklist as unknown as Prisma.InputJsonArray,
                      },
                    },
                  }
                : {}),
            })),
          },
        },
      });
      await writeAudit(tx, actor, 'project.create', 'project', project.id, {
        code: project.code,
        name: project.name,
        phases: plan.length,
        gates: plan.filter((p) => p.gate).length,
      });
      // API-05: phase đầu tiên có task theo template ngay khi tạo dự án (design 7, bước 2).
      const first = await tx.phase.findUniqueOrThrow({
        where: { projectId_code: { projectId: project.id, code: 'P0' } },
      });
      await generatePhaseTasks(
        tx,
        actor,
        { id: first.id, code: 'P0', projectId: project.id },
        { queue: input.startFirstPhase },
      );
      return project.id;
    });
    return this.get(id);
  }

  /** Danh sách dự án kèm tiến độ, việc chờ PM và chi phí agent (trang /projects). */
  async list(status?: 'active' | 'paused' | 'done') {
    const rows = await this.db().project.findMany({
      where: status ? { status } : {},
      include: LIST_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    const projectIds = rows.map((r) => r.id);
    const [counts, costs] = await Promise.all([
      this.openBlocking(projectIds),
      Promise.all(
        projectIds.map((projectId) =>
          this.db().agentRun.aggregate({
            _sum: { costUsd: true },
            where: { task: { phase: { projectId } } },
          }),
        ),
      ),
    ]);
    return rows.map((r, i) => {
      const current = r.phases.find((p) => p.code === r.currentPhase);
      return {
        ...this.summary(r, counts.get(r.id) ?? 0),
        progress: projectProgress({
          projectStatus: r.status,
          phases: r.phases,
          currentPhaseTasks: current?.tasks.map((t) => t.status) ?? [],
        }),
        pendingGates: r.phases.filter((p) => p.status === 'awaiting_gate').length,
        pendingReviews: r.phases.reduce(
          (n, p) => n + p.tasks.filter((t) => t.status === 'awaiting_review').length,
          0,
        ),
        costUsd: Number(costs[i]?._sum.costUsd ?? 0),
      };
    });
  }

  async get(id: string) {
    const row = await this.db().project.findUnique({ where: { id }, include: DETAIL_INCLUDE });
    if (!row) throw new NotFoundException('Không tìm thấy dự án');
    const counts = await this.openBlocking([id]);
    return this.detail(row, counts.get(id) ?? 0);
  }

  async update(id: string, input: UpdateProjectInput, actor: Principal) {
    await this.assertExists(id);
    await this.db().$transaction(async (tx) => {
      await tx.project.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.tokenBudget !== undefined ? { tokenBudget: input.tokenBudget } : {}),
          ...(input.techStack !== undefined
            ? { techStack: input.techStack as Prisma.InputJsonObject }
            : {}),
        },
      });
      await writeAudit(tx, actor, 'project.update', 'project', id, input as Prisma.InputJsonObject);
    });
    return this.get(id);
  }

  private async openBlocking(ids: string[]): Promise<Map<string, number>> {
    if (ids.length === 0) return new Map();
    const groups = await this.db().question.groupBy({
      by: ['projectId'],
      where: { projectId: { in: ids }, blocking: true, status: { not: 'answered' } },
      _count: { _all: true },
    });
    return new Map(groups.map((g) => [g.projectId, g._count._all]));
  }

  private summary(r: SummaryRow, openBlockingQuestions: number) {
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      status: r.status,
      currentPhase: r.currentPhase,
      customer: r.customer,
      openBlockingQuestions,
      createdAt: r.createdAt,
    };
  }

  private detail(r: DetailRow, openBlockingQuestions: number) {
    return {
      ...this.summary(r, openBlockingQuestions),
      tokenBudget: r.tokenBudget,
      techStack: r.techStack,
      repoUrl: r.repoUrl,
      updatedAt: r.updatedAt,
      phases: r.phases.map((p) => ({
        id: p.id,
        code: p.code,
        status: p.status,
        startedAt: p.startedAt,
        approvedAt: p.approvedAt,
        gate: p.gate
          ? {
              id: p.gate.id,
              code: p.gate.code,
              name: GATE_CHECKLISTS[p.gate.code].name,
              status: p.gate.status,
              // Mục auto luôn tính lại theo số liệu mới nhất (API-05)
              checklist: evaluateGate(p.gate.checklist as unknown as ChecklistItem[], {
                ...(p.gate.metrics as GateMetrics),
                openBlockingQuestions,
              }),
              decidedAt: p.gate.decidedAt,
            }
          : null,
      })),
    };
  }
}
