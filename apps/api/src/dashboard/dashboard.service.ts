import { Injectable } from '@nestjs/common';
import {
  PM_TIME_ZONE,
  buildSchedule,
  localDay,
  projectProgress,
  scheduleWindows,
  type CountedJob,
  type ScheduleRunStats,
} from '@agentic-pm/shared';
import type { Prisma } from '../generated/prisma/client.js';
import { ProjectsService } from '../projects/projects.service.js';
import { ReviewsService } from '../reviews/reviews.service.js';
import type { DashboardDto } from './dto.js';

const INBOX_LIMIT = 5;
const FAILED = ['failed', 'timeout', 'budget_exceeded'] as const;

/** UI-02: số liệu Dashboard tính trên DB; ngày/tháng theo giờ Việt Nam. */
@Injectable()
export class DashboardService {
  constructor(
    private readonly projects: ProjectsService,
    private readonly reviews: ReviewsService,
  ) {}

  private db() {
    return this.projects.db();
  }

  async get(now = new Date()): Promise<DashboardDto> {
    const day = localDay(now);
    const [inbox, projects, runs, costToday, costMonth, schedule] = await Promise.all([
      this.reviews.inbox(),
      this.projectRows(),
      this.runsToday(day.dayStart),
      this.cost(day.dayStart),
      this.cost(day.monthStart),
      this.scheduleStats(day),
    ]);
    const executions = await this.todayExecutions(day.dayStart);

    const pendingTasks = new Map<string, number>();
    for (const t of inbox.tasks)
      pendingTasks.set(t.projectId, (pendingTasks.get(t.projectId) ?? 0) + 1);
    const pendingGates = new Map<string, number>();
    for (const g of inbox.gates)
      pendingGates.set(g.projectId, (pendingGates.get(g.projectId) ?? 0) + 1);

    const rows = projects
      .map((p) => {
        const current = p.phases.find((ph) => ph.code === p.currentPhase);
        return {
          id: p.id,
          code: p.code,
          name: p.name,
          customer: p.customer?.name ?? null,
          status: p.status,
          currentPhase: p.currentPhase,
          progress: projectProgress({
            projectStatus: p.status,
            phases: p.phases,
            currentPhaseTasks: current?.tasks.map((t) => t.status) ?? [],
          }),
          pendingTasks: pendingTasks.get(p.id) ?? 0,
          pendingGates: pendingGates.get(p.id) ?? 0,
          openBlockingQuestions: p._count.questions,
        };
      })
      // Có việc chờ PM lên trước, rồi dự án đang chạy, rồi theo mã.
      .sort(
        (a, b) =>
          b.pendingTasks + b.pendingGates - (a.pendingTasks + a.pendingGates) ||
          (a.status === b.status ? 0 : a.status === 'active' ? -1 : 1) ||
          a.code.localeCompare(b.code),
      );

    return {
      generatedAt: now,
      date: day.date,
      timeZone: PM_TIME_ZONE,
      kpis: {
        activeProjects: rows.filter((r) => r.status === 'active').length,
        waitingOnCustomer: rows.filter((r) => r.openBlockingQuestions > 0).length,
        pending: {
          total: inbox.tasks.length + inbox.gates.length,
          tasks: inbox.tasks.length,
          gates: inbox.gates.length,
        },
        runsToday: runs,
        cost: { today: costToday, month: costMonth },
      },
      projects: rows,
      inbox: { tasks: inbox.tasks.slice(0, INBOX_LIMIT), gates: inbox.gates.slice(0, INBOX_LIMIT) },
      schedule: buildSchedule(now, schedule).map((item) => ({
        ...item,
        execution: executions.get(item.job) ?? null,
      })),
    };
  }

  private projectRows() {
    return this.db().project.findMany({
      where: { status: { not: 'done' } },
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        currentPhase: true,
        customer: { select: { name: true } },
        phases: {
          select: { code: true, status: true, tasks: { select: { status: true } } },
        },
        _count: {
          select: { questions: { where: { blocking: true, status: { not: 'answered' } } } },
        },
      },
    });
  }

  private async runsToday(from: Date) {
    const where: Prisma.AgentRunWhereInput = { startedAt: { gte: from } };
    const [total, running, groups] = await Promise.all([
      this.db().agentRun.count({ where }),
      this.db().agentRun.count({ where: { ...where, endedAt: null } }),
      this.db().agentRun.groupBy({
        by: ['exitStatus'],
        where: { ...where, endedAt: { not: null } },
        _count: { _all: true },
      }),
    ]);
    const n = (pred: (s: string | null) => boolean) =>
      groups.filter((g) => pred(g.exitStatus)).reduce((sum, g) => sum + g._count._all, 0);
    return {
      total,
      succeeded: n((s) => s === 'success'),
      failed: n((s) => (FAILED as readonly (string | null)[]).includes(s)),
      running,
      cancelled: n((s) => s === 'cancelled'),
    };
  }

  private async cost(from: Date): Promise<number> {
    const agg = await this.db().agentRun.aggregate({
      where: { startedAt: { gte: from } },
      _sum: { costUsd: true },
    });
    return Number(agg._sum.costUsd ?? 0);
  }

  /** SCH-01: lần chạy gần nhất của mỗi job từ đầu ngày (giờ VN). */
  private async todayExecutions(from: Date) {
    const rows = await this.db().jobExecution.findMany({
      where: { startedAt: { gte: from } },
      orderBy: { startedAt: 'desc' },
      select: { job: true, status: true, startedAt: true, trigger: true },
    });
    const last = new Map<string, { status: string; startedAt: Date; trigger: string }>();
    for (const r of rows) {
      if (!last.has(r.job))
        last.set(r.job, { status: r.status, startedAt: r.startedAt, trigger: r.trigger });
    }
    return last;
  }

  private async scheduleStats(day: ReturnType<typeof localDay>) {
    const windows = scheduleWindows(day);
    const out: Partial<Record<CountedJob, ScheduleRunStats>> = {};
    for (const job of Object.keys(windows) as CountedJob[]) {
      const w = windows[job];
      const where: Prisma.AgentRunWhereInput = { startedAt: { gte: w.from, lt: w.to } };
      const [total, running] = await Promise.all([
        this.db().agentRun.count({ where }),
        this.db().agentRun.count({ where: { ...where, endedAt: null } }),
      ]);
      out[job] = { total, running };
    }
    return out;
  }
}
