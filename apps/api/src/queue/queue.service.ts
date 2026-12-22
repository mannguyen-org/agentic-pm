import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  type AgentJob,
  agentJobSchema,
  DEFAULT_RUN_SETTINGS,
  type DispatchCandidate,
  QUEUE_NAME,
  runTimeoutMin,
  selectForDispatch,
} from '@agentic-pm/shared';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type { Principal } from '../auth/policy.js';
import { writeAudit } from '../common/audit.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig, QueueConfig } from '../config/config.js';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ReviewsService } from '../reviews/reviews.service.js';
import { TasksService } from '../tasks/tasks.service.js';
import { projectBudget } from '../workflow/budget.js';
import { emitEvent } from '../workflow/outbox.js';
import { TaskHooks, type TaskTransitioned } from '../workflow/task-hooks.js';

/** Người thực hiện các bước tự động của queue (giao job, retry, block). */
export const QUEUE_ACTOR: Principal = {
  kind: 'service',
  id: 'queue',
  role: 'scheduler',
  name: 'queue',
};

/** Khoá advisory của Postgres: mỗi lúc chỉ một lần dispatch (nhiều instance API vẫn đúng). */
const DISPATCH_LOCK = 0x52554e3031; // "RUN01"

type Tx = Prisma.TransactionClient;

/**
 * RUN-01: giao task queued cho runner qua BullMQ.
 * Postgres là nguồn sự thật cho chỗ chạy (1a): task `running` hoặc `queued` đã có
 * `dispatched_at` đang giữ chỗ. Chỉ đẩy job khi còn chỗ: toàn hệ thống / mỗi dự án.
 * BullMQ đặt global concurrency làm chốt cứng phía worker.
 */
@Injectable()
export class QueueService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Queue');
  private readonly cfg: QueueConfig | null;
  private connection: Redis | null = null;
  private queue: Queue<AgentJob> | null = null;
  private wake: NodeJS.Timeout | null = null;
  private concurrencySet = false;

  constructor(
    @Inject(APP_CONFIG) config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly reviews: ReviewsService,
    private readonly hooks: TaskHooks,
  ) {
    this.cfg = config.queue;
  }

  async onModuleInit(): Promise<void> {
    if (!this.cfg || !this.prisma.client) return;
    // Producer: lỗi nhanh khi mất Redis (không treo transaction đang giữ khoá dispatch).
    this.connection = new Redis(this.cfg.redisUrl, {
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
    });
    this.connection.on('error', (err) => this.logger.warn(`Redis: ${err.message}`));
    await new Promise<void>((resolve) => {
      this.connection?.once('ready', resolve);
      setTimeout(resolve, 5000).unref();
    });
    this.queue = new Queue<AgentJob>(QUEUE_NAME, {
      connection: this.connection,
      prefix: this.cfg.prefix,
      defaultJobOptions: {
        // Retry đi qua state machine của task (2a), BullMQ chỉ chạy mỗi job một lần.
        attempts: 1,
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 5000 },
      },
    });
    this.hooks.on((e) => this.onTransition(e));
  }

  async onModuleDestroy(): Promise<void> {
    if (this.wake) clearTimeout(this.wake);
    await this.queue?.close();
    this.connection?.disconnect();
  }

  /** Sau mỗi transition (3a): run lỗi thì retry hoặc block, rồi giao job vào chỗ trống. */
  private async onTransition(e: TaskTransitioned): Promise<void> {
    if (e.event === 'start') return; // không đổi số chỗ đang bận
    if (e.to === 'failed') await this.recover(e.taskId);
    await this.dispatch();
  }

  /** Còn lượt: retry sau backoff. Hết lượt hoặc hết ngân sách: block (dead-letter). */
  private async recover(taskId: string): Promise<void> {
    const { cfg } = this.ready();
    try {
      await this.tasks.transition(taskId, { event: 'retry' }, QUEUE_ACTOR, {
        notBefore: new Date(Date.now() + cfg.retryBackoffMs),
      });
      return;
    } catch {
      // retry bị chặn (hết lượt, phụ thuộc, phase, ngân sách) → thử block
    }
    try {
      await this.tasks.transition(taskId, { event: 'block' }, QUEUE_ACTOR);
    } catch (err) {
      // Còn lượt nhưng guard khác chặn retry: để failed cho PM xử lý
      this.logger.warn(`task ${taskId} giữ failed: ${String(err)}`);
    }
  }

  /** Giao các task đủ điều kiện theo ưu tiên, trả id các task vừa giao. */
  async dispatch(actor: Principal = QUEUE_ACTOR): Promise<string[]> {
    const { db, cfg, queue } = this.ready();
    // Đặt lúc dispatch đầu tiên chứ không lúc khởi động: Redis chậm lên không làm sập API.
    if (!this.concurrencySet) {
      await queue.setGlobalConcurrency(cfg.limits.global);
      this.concurrencySet = true;
    }
    const now = new Date();
    const ids = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${DISPATCH_LOCK})`;
      const busy = await tx.$queryRaw<Array<{ projectId: string; n: number }>>`
        SELECT ph."project_id" AS "projectId", count(*)::int AS "n"
        FROM "task" t JOIN "phase" ph ON ph."id" = t."phase_id"
        WHERE t."status" = 'running' OR (t."status" = 'queued' AND t."dispatched_at" IS NOT NULL)
        GROUP BY ph."project_id"`;
      const rows = await tx.task.findMany({
        where: {
          status: 'queued',
          dispatchedAt: null,
          OR: [{ notBefore: null }, { notBefore: { lte: now } }],
          phase: { project: { status: 'active' } },
        },
        include: {
          phase: { select: { code: true, projectId: true } },
          reviews: { where: { decision: 'changes' }, select: { id: true }, take: 1 },
        },
      });
      const candidates: DispatchCandidate[] = rows.map((r) => ({
        taskId: r.id,
        projectId: r.phase.projectId,
        rework: r.reviews.length > 0,
        dueDate: r.dueDate,
        priority: r.priority,
        queuedAt: r.updatedAt,
      }));
      const picked = selectForDispatch(
        candidates,
        new Map(busy.map((b) => [b.projectId, b.n])),
        cfg.limits,
      );
      if (picked.length === 0) return [];

      const profiles = new Map((await tx.agentProfile.findMany()).map((p) => [p.role, p] as const));
      const jobs: Array<{ name: string; data: AgentJob; opts: { jobId: string } }> = [];
      for (const c of picked) {
        const row = rows.find((r) => r.id === c.taskId) as (typeof rows)[number];
        const profile = profiles.get(row.agentRole);
        const data = agentJobSchema.parse({
          taskId: row.id,
          projectId: c.projectId,
          attempt: row.attempt + 1,
          agentRole: row.agentRole,
          skill: row.skill,
          model: profile?.model ?? DEFAULT_RUN_SETTINGS.model,
          budget: {
            maxTokens: profile?.budgetTokens ?? DEFAULT_RUN_SETTINGS.budgetTokens,
            projectRemaining: await this.remaining(tx, c.projectId),
          },
          timeoutMin: runTimeoutMin(row.phase.code),
          rework: c.rework,
          feedback: c.rework ? (await this.reviews.feedback(row.id)).markdown : '',
        } satisfies AgentJob);
        const jobId = `${row.id}-${now.getTime()}`;
        await tx.task.update({ where: { id: row.id }, data: { dispatchedAt: now } });
        const payload = { jobId, attempt: data.attempt, rework: data.rework, model: data.model };
        await emitEvent(tx, actor, {
          type: 'task.dispatched',
          aggregateType: 'task',
          aggregateId: row.id,
          projectId: c.projectId,
          payload,
        });
        await writeAudit(tx, actor, 'queue.dispatch', 'task', row.id, payload);
        jobs.push({ name: row.skill, data, opts: { jobId } });
      }
      // Trong transaction: Redis lỗi thì rollback, task không bị giữ chỗ oan.
      await queue.addBulk(jobs);
      return jobs.map((j) => j.data.taskId);
    });
    await this.scheduleWake(db);
    return ids;
  }

  /**
   * SCH-01 (watchdog): trả chỗ các task đã giao mà runner chưa nhận, gỡ job cũ còn chờ
   * trong BullMQ để không chạy trùng, rồi giao lại. Trả id task đã trả chỗ.
   */
  async redispatch(taskIds: readonly string[], actor: Principal = QUEUE_ACTOR): Promise<string[]> {
    const { db, queue } = this.ready();
    const freed: string[] = [];
    for (const id of taskIds) {
      const { count } = await db.task.updateMany({
        where: { id, status: 'queued', dispatchedAt: { not: null } },
        data: { dispatchedAt: null },
      });
      if (count === 0) continue;
      freed.push(id);
      await writeAudit(db, actor, 'queue.redispatch', 'task', id, {});
    }
    if (freed.length > 0) {
      const waiting = await queue.getJobs(['waiting', 'prioritized', 'delayed']);
      for (const j of waiting) if (freed.includes(j.data.taskId)) await j.remove();
    }
    return freed;
  }

  private async remaining(tx: Tx, projectId: string): Promise<number | null> {
    const b = await projectBudget(tx, projectId);
    return b.limit === null ? null : Math.max(0, b.limit - b.used);
  }

  /** Hẹn dispatch lại đúng lúc task retry sớm nhất hết backoff. */
  private async scheduleWake(db: PrismaClient): Promise<void> {
    const next = await db.task.findFirst({
      where: { status: 'queued', dispatchedAt: null, notBefore: { gt: new Date() } },
      orderBy: { notBefore: 'asc' },
      select: { notBefore: true },
    });
    if (this.wake) clearTimeout(this.wake);
    this.wake = null;
    if (!next?.notBefore) return;
    const delay = Math.max(0, next.notBefore.getTime() - Date.now()) + 5;
    this.wake = setTimeout(() => {
      this.dispatch().catch((err: unknown) =>
        this.logger.error(`dispatch hẹn giờ: ${String(err)}`),
      );
    }, delay);
    this.wake.unref();
  }

  /** Queue chỉ được dựng khi có cả DB và Redis (onModuleInit). */
  private ready(): { db: PrismaClient; cfg: QueueConfig; queue: Queue<AgentJob> } {
    if (!this.cfg || !this.queue) {
      throw new ServiceUnavailableException('Chưa cấu hình hàng đợi (REDIS_URL)');
    }
    return { db: this.prisma.client as PrismaClient, cfg: this.cfg, queue: this.queue };
  }
}
