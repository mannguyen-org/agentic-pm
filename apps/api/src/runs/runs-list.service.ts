import { Injectable } from '@nestjs/common';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { RunListDto, RunListItemDto, RunListQuery } from './runs-list.dto.js';

const STATUS_WHERE: Record<NonNullable<RunListQuery['status']>, Prisma.AgentRunWhereInput> = {
  running: { endedAt: null },
  success: { exitStatus: 'success' },
  error: { exitStatus: { in: ['failed', 'timeout', 'budget_exceeded'] } },
  cancelled: { exitStatus: 'cancelled' },
};

/** UI-06: danh sách run cho màn Agent Runs, mới nhất trước, phân trang bằng con trỏ. */
@Injectable()
export class RunsListService {
  constructor(private readonly prisma: PrismaService) {}

  async list(q: RunListQuery): Promise<RunListDto> {
    const db = this.prisma.client as PrismaClient;
    const where: Prisma.AgentRunWhereInput = {
      ...(q.projectId ? { task: { phase: { projectId: q.projectId } } } : {}),
      ...(q.status ? STATUS_WHERE[q.status] : {}),
      ...(q.before
        ? {
            OR: [
              { startedAt: { lt: q.before.at } },
              { startedAt: q.before.at, id: { lt: q.before.id } },
            ],
          }
        : {}),
    };
    const rows = await db.agentRun.findMany({
      where,
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
      include: {
        agentProfile: { select: { role: true } },
        skillVersion: { select: { skillName: true, version: true } },
        task: {
          select: {
            id: true,
            title: true,
            status: true,
            attempt: true,
            phase: { select: { project: { select: { id: true, code: true } } } },
          },
        },
      },
    });
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      runs: page.map((r): RunListItemDto => ({
        id: r.id,
        status: r.endedAt ? (r.exitStatus ?? 'failed') : 'running',
        exitStatus: r.exitStatus,
        startedAt: r.startedAt.toISOString(),
        endedAt: r.endedAt?.toISOString() ?? null,
        cancelRequested: r.cancelRequestedAt !== null && r.endedAt === null,
        model: r.model,
        agentRole: r.agentProfile.role,
        skillVersion: r.skillVersion
          ? `${r.skillVersion.skillName}@${r.skillVersion.version}`
          : null,
        tokensIn: r.tokensIn,
        tokensOut: r.tokensOut,
        costUsd: r.costUsd.toNumber(),
        prUrl: r.prUrl,
        task: {
          id: r.task.id,
          title: r.task.title,
          status: r.task.status,
          attempt: r.task.attempt,
        },
        project: r.task.phase.project,
      })),
      next: rows.length > q.limit && last ? `${last.startedAt.toISOString()}|${last.id}` : null,
    };
  }
}
