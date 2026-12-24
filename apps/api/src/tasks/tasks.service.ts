import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  allowedEvents,
  decideTransition,
  findDependencyCycle,
  type GuardContext,
  type TaskActorRole,
  type TaskFailure,
} from '@agentic-pm/shared';
import type { Principal } from '../auth/policy.js';
import { writeAudit } from '../common/audit.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ProjectsService } from '../projects/projects.service.js';
import { projectBudget } from '../workflow/budget.js';
import { emitEvent } from '../workflow/outbox.js';
import { syncPhaseAfterTask } from '../workflow/phase-sync.js';
import { TaskHooks } from '../workflow/task-hooks.js';
import { recordTaskReview, validateReview, type ReviewEvent } from '../reviews/record.js';
import type { CreateTaskInput, ReviewInput, TransitionInput, UpdateTaskInput } from './dto.js';

type Tx = Prisma.TransactionClient;

const isReviewEvent = (i: TransitionInput): i is ReviewInput & { event: ReviewEvent } =>
  i.event === 'approve' || i.event === 'request_changes' || i.event === 'reject';

const TASK_INCLUDE = {
  phase: { select: { code: true, status: true, projectId: true } },
  dependsOn: { select: { dependsOnId: true, dependsOn: { select: { status: true } } } },
} as const satisfies Prisma.TaskInclude;
type TaskRow = Prisma.TaskGetPayload<{ include: typeof TASK_INCLUDE }>;

/** Role trong state machine; reporter chỉ đọc nên không bắn được sự kiện nào. */
function actorRole(p: Principal): TaskActorRole | null {
  return p.role === 'reporter' ? null : p.role;
}

type Budget = GuardContext['budget'];

/** CHECK trong DB giới hạn last_failure vào TASK_FAILURES. */
function contextOf(row: TaskRow, budget: Budget): GuardContext {
  return {
    attempt: row.attempt,
    lastFailure: row.lastFailure as TaskFailure | null,
    dependencies: row.dependsOn.map((d) => d.dependsOn.status),
    phaseStatus: row.phase.status,
    budget,
  };
}

/** API-04: workflow engine của Task. Luật chuyển nằm ở @agentic-pm/shared (task-machine). */
@Injectable()
export class TasksService {
  constructor(
    private readonly projects: ProjectsService,
    private readonly hooks: TaskHooks,
  ) {}

  private db() {
    return this.projects.db();
  }

  async create(projectId: string, input: CreateTaskInput, actor: Principal) {
    await this.projects.assertExists(projectId);
    const id = await this.db().$transaction(async (tx) => {
      const phase = await tx.phase.findUniqueOrThrow({
        where: { projectId_code: { projectId, code: input.phase } },
      });
      if (phase.status !== 'active') {
        throw new ConflictException(
          `Phase ${input.phase} chưa mở (${phase.status}), chưa tạo task được`,
        );
      }
      const deps = input.dependsOn ?? [];
      await this.assertSameProject(tx, projectId, deps);
      const task = await tx.task.create({
        data: {
          phaseId: phase.id,
          title: input.title,
          description: input.description ?? '',
          agentRole: input.agentRole,
          skill: input.skill,
          priority: input.priority ?? 'medium',
          dueDate: input.dueDate ?? null,
          inputRefs: input.inputRefs ?? [],
          dependsOn: { create: deps.map((dependsOnId) => ({ dependsOnId })) },
        },
      });
      await emitEvent(tx, actor, {
        type: 'task.created',
        aggregateType: 'task',
        aggregateId: task.id,
        projectId: projectId,
        payload: {
          phase: input.phase,
          agentRole: input.agentRole,
          dependsOn: deps,
        },
      });
      await writeAudit(tx, actor, 'task.create', 'task', task.id, {
        projectId,
        title: input.title,
      });
      return task.id;
    });
    return this.get(id, actor);
  }

  async list(projectId: string, actor: Principal) {
    await this.projects.assertExists(projectId);
    const rows = await this.db().task.findMany({
      where: { phase: { projectId } },
      include: TASK_INCLUDE,
      orderBy: { createdAt: 'asc' },
    });
    const budget = await projectBudget(this.db(), projectId);
    return rows.map((r) => this.toDto(r, actor, budget));
  }

  async get(id: string, actor: Principal) {
    const row = await this.db().task.findUnique({ where: { id }, include: TASK_INCLUDE });
    if (!row) throw new NotFoundException('Không tìm thấy task');
    return this.toDto(row, actor, await projectBudget(this.db(), row.phase.projectId));
  }

  /** Sửa task khi còn draft; đổi dependsOn thì kiểm tra cùng dự án và không tạo vòng. */
  async update(id: string, input: UpdateTaskInput, actor: Principal) {
    await this.db().$transaction(async (tx) => {
      const task = await this.load(tx, id);
      if (task.status !== 'draft') {
        throw new ConflictException(`Chỉ sửa được task ở draft (đang ${task.status})`);
      }
      const projectId = task.phase.projectId;
      if (input.dependsOn) {
        await this.assertSameProject(tx, projectId, input.dependsOn);
        const others = await tx.taskDependency.findMany({
          where: { task: { phase: { projectId } }, NOT: { taskId: id } },
        });
        const cycle = findDependencyCycle([
          ...others.map((e) => [e.taskId, e.dependsOnId] as const),
          ...input.dependsOn.map((d) => [id, d] as const),
        ]);
        if (cycle) throw new ConflictException(`Phụ thuộc tạo vòng: ${cycle.join(' → ')}`);
        await tx.taskDependency.deleteMany({ where: { taskId: id } });
        await tx.taskDependency.createMany({
          data: input.dependsOn.map((dependsOnId) => ({ taskId: id, dependsOnId })),
        });
      }
      await tx.task.update({
        where: { id },
        data: {
          title: input.title,
          description: input.description,
          skill: input.skill,
          priority: input.priority,
          dueDate: input.dueDate,
          inputRefs: input.inputRefs,
        },
      });
      await writeAudit(tx, actor, 'task.update', 'task', id, {
        fields: Object.keys(input),
      });
    });
    return this.get(id, actor);
  }

  /**
   * UI-03: đưa các task draft của phase hiện tại vào hàng đợi (dự án tạo với
   * startFirstPhase=false). Task còn chờ phụ thuộc giữ draft. Gọi lại an toàn.
   * Task PM yêu cầu sửa (changes_requested) cũng vào lại hàng đợi ngay (requeue),
   * không phải chờ job rework-run 13:00.
   */
  async startCurrentPhase(projectId: string, actor: Principal) {
    await this.projects.assertExists(projectId);
    const project = await this.db().project.findUniqueOrThrow({
      where: { id: projectId },
      select: { status: true, currentPhase: true },
    });
    if (project.status !== 'active') {
      throw new ConflictException(`Dự án đang ${project.status}, không start được`);
    }
    const drafts = await this.db().task.findMany({
      where: {
        status: { in: ['draft', 'changes_requested'] },
        phase: { projectId, code: project.currentPhase },
      },
      include: TASK_INCLUDE,
      orderBy: { createdAt: 'asc' },
    });
    const queued: string[] = [];
    const waiting: string[] = [];
    for (const t of drafts) {
      const ready = t.dependsOn.every((d) => d.dependsOn.status === 'approved');
      if (!ready) {
        waiting.push(t.id);
        continue;
      }
      try {
        const event = t.status === 'draft' ? 'queue' : 'requeue';
        await this.transition(t.id, { event }, actor);
        queued.push(t.id);
      } catch (err) {
        if (!(err instanceof ConflictException)) throw err;
        waiting.push(t.id);
      }
    }
    await writeAudit(this.db(), actor, 'project.start', 'project', projectId, {
      phase: project.currentPhase,
      queued,
      waiting,
    });
    return { projectId, phase: project.currentPhase, queued, waiting };
  }

  /**
   * Bắn sự kiện lên task: quyết định bằng state machine dùng chung, ghi bằng
   * updateMany có điều kiện (status + attempt) để hai request đồng thời chỉ một cái thắng.
   */
  async transition(
    id: string,
    input: TransitionInput,
    actor: Principal,
    opts: { notBefore?: Date } = {},
  ) {
    const to = await this.db().$transaction(async (tx) => {
      const task = await this.load(tx, id);
      const role = actorRole(actor);
      if (!role) throw new ForbiddenException('Vai trò chỉ đọc, không đổi trạng thái task');
      const ctx = await this.guardContext(tx, task);
      const d = decideTransition(task.status, input.event, role, ctx);
      if (!d.ok) {
        if (d.code === 'forbidden') throw new ForbiddenException(d.reason);
        throw new ConflictException(d.guard ? { message: d.reason, details: [d.guard] } : d.reason);
      }
      const review = isReviewEvent(input) ? input : null;
      if (review) await validateReview(tx, task.phase.projectId, review.event, review);
      const attempt =
        d.attempt === 'increment' ? task.attempt + 1 : d.attempt === 'reset' ? 0 : task.attempt;
      const lastFailure: TaskFailure | null =
        input.event === 'fail' ? input.reason : d.attempt === 'reset' ? null : ctx.lastFailure;
      const { count } = await tx.task.updateMany({
        where: { id, status: task.status, attempt: task.attempt },
        data: {
          status: d.to,
          attempt,
          lastFailure,
          // RUN-01: vào lại hàng đợi thì trả chỗ chạy; retry tự động thì chờ backoff
          ...(d.to === 'queued' ? { dispatchedAt: null, notBefore: opts.notBefore ?? null } : {}),
        },
      });
      if (count === 0) throw new ConflictException('Task vừa bị thay đổi bởi request khác');
      const recorded = review ? await recordTaskReview(tx, actor, id, review.event, review) : null;
      const payload = {
        event: input.event,
        from: task.status,
        to: d.to,
        attempt,
        ...(input.event === 'fail' ? { reason: lastFailure } : {}),
        ...(recorded ?? {}),
      };
      await emitEvent(tx, actor, {
        type: d.domainEvent,
        aggregateType: 'task',
        aggregateId: id,
        projectId: task.phase.projectId,
        payload,
      });
      await writeAudit(tx, actor, 'task.transition', 'task', id, payload);
      if (d.to === 'approved' || d.to === 'rejected')
        await syncPhaseAfterTask(tx, actor, task.phaseId);
      return d.to;
    });
    await this.hooks.emit({ taskId: id, event: input.event, to });
    return this.get(id, actor);
  }

  private async load(tx: Tx, id: string): Promise<TaskRow> {
    const row = await tx.task.findUnique({ where: { id }, include: TASK_INCLUDE });
    if (!row) throw new NotFoundException('Không tìm thấy task');
    return row;
  }

  private async assertSameProject(tx: Tx, projectId: string, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const n = await tx.task.count({ where: { id: { in: ids }, phase: { projectId } } });
    if (n !== ids.length) {
      throw new BadRequestException(['dependsOn: task phụ thuộc phải thuộc cùng dự án']);
    }
  }

  private async guardContext(tx: Tx, task: TaskRow): Promise<GuardContext> {
    return contextOf(task, await projectBudget(tx, task.phase.projectId));
  }

  private toDto(row: TaskRow, actor: Principal, budget: Budget) {
    const role = actorRole(actor);
    return {
      id: row.id,
      projectId: row.phase.projectId,
      phase: row.phase.code,
      title: row.title,
      description: row.description,
      agentRole: row.agentRole,
      skill: row.skill,
      status: row.status,
      priority: row.priority,
      inputRefs: row.inputRefs,
      dueDate: row.dueDate,
      attempt: row.attempt,
      lastFailure: row.lastFailure,
      dependsOn: row.dependsOn.map((d) => d.dependsOnId),
      allowedEvents: role ? allowedEvents(row.status, role, contextOf(row, budget)) : [],
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
