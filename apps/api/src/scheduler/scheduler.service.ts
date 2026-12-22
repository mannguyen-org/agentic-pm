import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import {
  type JobExecutionStatus,
  type PhaseCode,
  runTimeoutMin,
  type SchedulerJob,
  watchdogPlan,
} from '@agentic-pm/shared';
import type { Principal } from '../auth/policy.js';
import { actorOf, writeAudit } from '../common/audit.js';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QUEUE_ACTOR, QueueService } from '../queue/queue.service.js';
import { RunsService } from '../runs/runs.service.js';
import { TasksService } from '../tasks/tasks.service.js';

/** Người thực hiện job theo lịch (Coolify Scheduled Task gọi CLI). */
export const SCHEDULER_ACTOR: Principal = {
  kind: 'service',
  id: 'scheduler',
  role: 'scheduler',
  name: 'scheduler',
};

/** Lần chạy dở quá chừng này coi như tiến trình đã chết (container restart, OOM). */
const STALE_RUNNING_MS = 60 * 60_000;
const NIGHTLY_NOTE = 'Chưa có bước quét SCA / E2E staging trong kế hoạch; job chỉ ghi lịch sử.';

type Outcome = { status: Exclude<JobExecutionStatus, 'running'>; result: Prisma.InputJsonObject };
type Execution = Awaited<ReturnType<PrismaClient['jobExecution']['findFirstOrThrow']>>;

const isUniqueViolation = (e: unknown) =>
  typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'P2002';

/** SCH-01: chạy job theo lịch, ghi lịch sử job_execution, không chạy chồng. */
@Injectable()
export class SchedulerService {
  private readonly logger = new Logger('Scheduler');

  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
    private readonly tasks: TasksService,
    private readonly runs: RunsService,
  ) {}

  private db(): PrismaClient {
    if (!this.prisma.client) throw new ServiceUnavailableException('Chưa cấu hình database');
    return this.prisma.client;
  }

  /**
   * Chạy một job. `by` là người kích hoạt (scheduler cho cron, PM cho Run now);
   * mọi bước đổi trạng thái task vẫn đi dưới vai trò scheduler.
   */
  async run(job: SchedulerJob, by: Principal): Promise<Execution> {
    const db = this.db();
    const trigger = by.role === 'pm' ? 'manual' : 'cron';
    const triggeredBy = actorOf(by);
    await this.reapStale(db, job);

    let exec: Execution;
    try {
      exec = await db.jobExecution.create({ data: { job, trigger, triggeredBy } });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      const skipped = await db.jobExecution.create({
        data: {
          job,
          trigger,
          triggeredBy,
          status: 'skipped',
          endedAt: new Date(),
          result: { reason: 'Lần chạy trước của job này đang chạy' },
        },
      });
      await writeAudit(db, by, 'job.run', 'job_execution', skipped.id, { job, status: 'skipped' });
      return skipped;
    }

    let status: JobExecutionStatus;
    let result: Prisma.InputJsonObject | undefined;
    let error: string | null = null;
    try {
      const out = await this.execute(job);
      status = out.status;
      result = out.result;
    } catch (err) {
      status = 'failed';
      error = err instanceof Error ? err.message : String(err);
      this.logger.error(`${job} lỗi: ${error}`);
    }
    const done = await db.jobExecution.update({
      where: { id: exec.id },
      data: { status, endedAt: new Date(), error, ...(result ? { result } : {}) },
    });
    await writeAudit(db, by, 'job.run', 'job_execution', exec.id, {
      job,
      trigger,
      status,
      ...(result ?? {}),
    });
    return done;
  }

  async list(q: { job?: SchedulerJob; limit: number }): Promise<Execution[]> {
    return this.db().jobExecution.findMany({
      where: q.job ? { job: q.job } : {},
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take: q.limit,
    });
  }

  /** Lần chạy dở quá 1 giờ: tiến trình đã chết, đóng lại để job chạy được tiếp. */
  private async reapStale(db: PrismaClient, job: SchedulerJob): Promise<void> {
    await db.jobExecution.updateMany({
      where: { job, status: 'running', startedAt: { lt: new Date(Date.now() - STALE_RUNNING_MS) } },
      data: { status: 'failed', endedAt: new Date(), error: 'Tiến trình bị ngắt giữa chừng' },
    });
  }

  private execute(job: SchedulerJob): Promise<Outcome> {
    switch (job) {
      case 'daily-run':
        return this.dailyRun();
      case 'rework-run':
        return this.reworkRun();
      case 'watchdog':
        return this.watchdog();
      case 'nightly-scan':
        return Promise.resolve({ status: 'skipped', result: { note: NIGHTLY_NOTE } });
    }
  }

  /** 08:00: giao các task đang chờ (hết backoff, có chỗ trống). */
  private async dailyRun(): Promise<Outcome> {
    const dispatched = await this.queue.dispatch(QUEUE_ACTOR);
    return { status: 'success', result: { dispatched } };
  }

  /** 13:00: task PM yêu cầu sửa buổi sáng vào lại hàng đợi rồi giao. */
  private async reworkRun(): Promise<Outcome> {
    const rows = await this.db().task.findMany({
      where: { status: 'changes_requested', phase: { project: { status: 'active' } } },
      select: { id: true },
      orderBy: { updatedAt: 'asc' },
    });
    const requeued: string[] = [];
    const held: Array<{ taskId: string; reason: string }> = [];
    for (const { id } of rows) {
      try {
        await this.tasks.transition(id, { event: 'requeue' }, SCHEDULER_ACTOR);
        requeued.push(id);
      } catch (err) {
        held.push({ taskId: id, reason: err instanceof Error ? err.message : String(err) });
      }
    }
    const dispatched = await this.queue.dispatch(QUEUE_ACTOR);
    return { status: 'success', result: { requeued, held, dispatched } };
  }

  /** Mỗi 15 phút: gỡ run treo, giao lại job mất, fail task mồ côi. */
  private async watchdog(): Promise<Outcome> {
    const db = this.db();
    const now = new Date();
    const [open, dispatched, running] = await Promise.all([
      db.agentRun.findMany({
        where: { endedAt: null },
        select: {
          id: true,
          taskId: true,
          startedAt: true,
          task: { select: { phase: { select: { code: true } } } },
          events: { select: { at: true }, orderBy: { seq: 'desc' }, take: 1 },
        },
      }),
      db.task.findMany({
        where: { status: 'queued', dispatchedAt: { not: null } },
        select: { id: true, dispatchedAt: true },
      }),
      db.task.findMany({
        where: { status: 'running' },
        select: {
          id: true,
          updatedAt: true,
          runs: { where: { endedAt: null }, select: { id: true } },
        },
      }),
    ]);
    const plan = watchdogPlan(
      {
        openRuns: open.map((r) => ({
          runId: r.id,
          taskId: r.taskId,
          startedAt: r.startedAt,
          lastEventAt: r.events[0]?.at ?? null,
          timeoutMin: runTimeoutMin(r.task.phase.code as PhaseCode),
        })),
        dispatched: dispatched.map((t) => ({
          taskId: t.id,
          dispatchedAt: t.dispatchedAt ?? now,
        })),
        running: running.map((t) => ({
          taskId: t.id,
          updatedAt: t.updatedAt,
          hasOpenRun: t.runs.length > 0,
        })),
      },
      now,
    );

    const timeoutRuns: string[] = [];
    for (const r of plan.timeoutRuns) {
      try {
        const run = await db.agentRun.findUniqueOrThrow({ where: { id: r.runId } });
        await this.runs.finish(
          r.runId,
          {
            exitStatus: 'timeout',
            tokensIn: run.tokensIn,
            tokensOut: run.tokensOut,
            costUsd: null,
          },
          SCHEDULER_ACTOR,
        );
        timeoutRuns.push(r.runId);
      } catch (err) {
        this.logger.warn(`không đóng được run ${r.runId}: ${String(err)}`);
        continue;
      }
      await this.failTask(r.taskId, 'timeout');
    }
    const orphanTasks: string[] = [];
    for (const id of plan.orphanTasks) if (await this.failTask(id, 'failed')) orphanTasks.push(id);
    const redispatched =
      plan.redispatch.length > 0 ? await this.queue.redispatch(plan.redispatch, QUEUE_ACTOR) : [];
    const dispatchedNow = await this.queue.dispatch(QUEUE_ACTOR);
    return {
      status: 'success',
      result: { timeoutRuns, orphanTasks, redispatched, dispatched: dispatchedNow },
    };
  }

  /** fail task đang running; retry/block theo luật RUN-01 chạy qua hook của queue. */
  private async failTask(taskId: string, reason: 'timeout' | 'failed'): Promise<boolean> {
    try {
      await this.tasks.transition(taskId, { event: 'fail', reason }, SCHEDULER_ACTOR);
      return true;
    } catch (err) {
      this.logger.warn(`không fail được task ${taskId}: ${String(err)}`);
      return false;
    }
  }
}
