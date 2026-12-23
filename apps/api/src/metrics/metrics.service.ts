import { Injectable } from '@nestjs/common';
import { type PilotMetrics, pilotMetrics } from '@agentic-pm/shared';
import { ProjectsService } from '../projects/projects.service.js';

const isText = (v: unknown): v is string => typeof v === 'string';

/** QA-02: KPI pilot của một dự án (first-pass, thời gian chờ duyệt, chi phí). Chỉ đọc. */
@Injectable()
export class MetricsService {
  constructor(private readonly projects: ProjectsService) {}

  async project(id: string, now = new Date()): Promise<PilotMetrics> {
    await this.projects.assertExists(id);
    const db = this.projects.db();
    const inProject = { phase: { projectId: id } };
    const [tasks, events, reviews, runs] = await Promise.all([
      db.task.findMany({
        where: inProject,
        select: { id: true, title: true, phase: { select: { code: true } } },
      }),
      db.domainEvent.findMany({
        where: { projectId: id, aggregateType: 'task' },
        select: { aggregateId: true, payload: true, createdAt: true },
      }),
      db.review.findMany({
        where: { task: inProject },
        select: { taskId: true, decision: true, decidedAt: true },
      }),
      db.agentRun.findMany({
        where: { task: inProject },
        select: { taskId: true, costUsd: true, exitStatus: true },
      }),
    ]);
    const transitions = events.flatMap((e) => {
      const p = e.payload as Record<string, unknown> | null;
      return p && isText(p['from']) && isText(p['to'])
        ? [{ taskId: e.aggregateId, from: p['from'], to: p['to'], at: e.createdAt }]
        : [];
    });
    return pilotMetrics({
      now,
      tasks: tasks.map((t) => ({ id: t.id, title: t.title, phase: t.phase.code })),
      transitions,
      reviews: reviews.flatMap((r) =>
        r.taskId ? [{ taskId: r.taskId, decision: r.decision, at: r.decidedAt }] : [],
      ),
      runs: runs.map((r) => ({
        taskId: r.taskId,
        costUsd: Number(r.costUsd),
        status: r.exitStatus,
      })),
    });
  }
}
