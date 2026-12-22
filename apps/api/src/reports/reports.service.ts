import { Inject, Injectable } from '@nestjs/common';
import {
  buildDailyReport,
  type DailyReport,
  gateOfPhase,
  localDay,
  type PhaseCode,
  projectProgress,
  type ReportProjectInput,
  type ReportTaskRef,
} from '@agentic-pm/shared';
import type { Principal } from '../auth/policy.js';
import { writeAudit } from '../common/audit.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';
import { ProjectsService } from '../projects/projects.service.js';

const FAILED = ['failed', 'timeout', 'budget_exceeded'] as const;

/** REP-01: dữ liệu báo cáo hằng ngày cho Hermes (Telegram 18:00); ngày theo giờ VN. */
@Injectable()
export class ReportsService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly projects: ProjectsService,
  ) {}

  private db() {
    return this.projects.db();
  }

  async daily(actor: Principal, now = new Date()): Promise<DailyReport> {
    const day = localDay(now);
    const db = this.db();
    const [rows, runsToday, costMonth, tokens] = await Promise.all([
      db.project.findMany({
        where: { status: { not: 'done' } },
        select: {
          id: true,
          code: true,
          name: true,
          status: true,
          currentPhase: true,
          tokenBudget: true,
          phases: {
            select: {
              code: true,
              status: true,
              tasks: {
                select: { id: true, title: true, status: true, updatedAt: true },
                orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
              },
            },
          },
          _count: {
            select: { questions: { where: { blocking: true, status: { not: 'answered' } } } },
          },
        },
        orderBy: { code: 'asc' },
      }),
      db.agentRun.findMany({
        where: { startedAt: { gte: day.dayStart } },
        select: {
          exitStatus: true,
          costUsd: true,
          task: { select: { phase: { select: { projectId: true } } } },
        },
      }),
      db.agentRun.aggregate({
        where: { startedAt: { gte: day.monthStart } },
        _sum: { costUsd: true },
      }),
      this.tokensByProject(),
    ]);

    const costToday = new Map<string, number>();
    for (const r of runsToday) {
      const id = r.task.phase.projectId;
      costToday.set(id, (costToday.get(id) ?? 0) + Number(r.costUsd ?? 0));
    }

    const projects = rows.map((p): ReportProjectInput => {
      const tasks = p.phases.flatMap((ph) => ph.tasks);
      const ref = (t: { id: string; title: string }): ReportTaskRef => ({
        id: t.id,
        title: t.title,
      });
      const where = (s: string) => tasks.filter((t) => t.status === s).map(ref);
      const current = p.phases.find((ph) => ph.code === p.currentPhase);
      const awaiting = p.phases.find((ph) => ph.status === 'awaiting_gate');
      return {
        id: p.id,
        code: p.code,
        name: p.name,
        status: p.status,
        phase: p.currentPhase as PhaseCode,
        progress: projectProgress({
          projectStatus: p.status,
          phases: p.phases.map((ph) => ({ code: ph.code as PhaseCode, status: ph.status })),
          currentPhaseTasks: current?.tasks.map((t) => t.status) ?? [],
        }),
        doneToday: tasks
          .filter((t) => t.status === 'approved' && t.updatedAt >= day.dayStart)
          .map(ref),
        running: where('running'),
        pendingTasks: where('awaiting_review'),
        pendingGate: awaiting ? gateOfPhase(awaiting.code as PhaseCode) : null,
        blocked: where('blocked'),
        failed: where('failed'),
        openQuestions: p._count.questions,
        tokens: { limit: p.tokenBudget, used: tokens.get(p.id) ?? 0 },
        costTodayUsd: round(costToday.get(p.id) ?? 0),
      };
    });

    const report = buildDailyReport({
      date: day.date,
      projects,
      runs: {
        total: runsToday.length,
        failed: runsToday.filter((r) =>
          (FAILED as readonly (string | null)[]).includes(r.exitStatus),
        ).length,
      },
      costTodayUsd: round(runsToday.reduce((n, r) => n + Number(r.costUsd ?? 0), 0)),
      costMonthUsd: round(Number(costMonth._sum.costUsd ?? 0)),
      budgetMonthUsd: this.config.report.monthlyBudgetUsd,
      consoleUrl: this.config.report.consoleUrl,
    });
    await writeAudit(db, actor, 'report.read', 'report', day.date, { kind: 'daily' });
    return report;
  }

  /** Token đã dùng của mỗi dự án (cùng cách tính với ngân sách API-04). */
  private async tokensByProject(): Promise<Map<string, number>> {
    const rows = await this.db().$queryRaw<Array<{ project_id: string; used: bigint | null }>>`
      SELECT ph.project_id, SUM(r.tokens_in + r.tokens_out) AS used
      FROM agent_run r JOIN task t ON t.id = r.task_id JOIN phase ph ON ph.id = t.phase_id
      GROUP BY ph.project_id`;
    return new Map(rows.map((r) => [r.project_id, Number(r.used ?? 0)]));
  }
}

/** Tiền làm tròn tới cent (tránh 1.9000000000000001). */
const round = (n: number) => Math.round(n * 100) / 100;
