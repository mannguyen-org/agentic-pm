import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { ProjectsService } from '../projects/projects.service.js';
import type { AuditPageDto, AuditQuery } from './dto.js';

@Injectable()
export class AuditService {
  constructor(private readonly projects: ProjectsService) {}

  /** Audit của một dự án, mới nhất trước, phân trang bằng cursor (id UUID v7). */
  async list(projectId: string, q: AuditQuery): Promise<AuditPageDto> {
    await this.projects.assertExists(projectId);
    const where: Prisma.AuditLogWhereInput = {
      projectId,
      ...(q.action ? { action: { startsWith: q.action } } : {}),
      ...(q.actor ? { actor: q.actor } : {}),
      ...(q.entity ? { entity: q.entity } : {}),
      ...(q.cursor ? { id: { lt: q.cursor } } : {}),
      createdAt: {
        ...(q.from ? { gte: new Date(q.from) } : {}),
        ...(q.to ? { lte: new Date(q.to) } : {}),
      },
    };
    const rows = await this.projects.db().auditLog.findMany({
      where,
      orderBy: { id: 'desc' },
      take: q.limit + 1,
    });
    const items = rows.slice(0, q.limit).map((r) => ({
      ...r,
      payload: r.payload as Record<string, unknown>,
    }));
    return {
      items,
      nextCursor: rows.length > q.limit ? (items[items.length - 1]?.id ?? null) : null,
    };
  }
}
