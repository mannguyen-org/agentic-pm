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
import { actorOf, writeAudit } from '../common/audit.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ProjectsService } from '../projects/projects.service.js';
import type { CreateTaskInput, TransitionInput, UpdateTaskInput } from './dto.js';

type Tx = Prisma.TransactionClient;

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

/** Ghi domain event (outbox, lựa chọn 1a) trong cùng transaction. */
async function emit(
  tx: Tx,
  actor: Principal,
  type: string,
  task: { id: string; projectId: string },
  payload: Prisma.InputJsonObject,
): Promise<void> {
  await tx.domainEvent.create({
    data: {
      type,
      aggregateType: 'task',
      aggregateId: task.id,
      projectId: task.projectId,
      payload,
      actor: actorOf(actor),
    },
  });
}

/** API-04: workflow engine của Task. Luật chuyển nằm ở @agentic-pm/shared (task-machine). */
@Injectable()
export class TasksService {
  constructor(private readonly projects: ProjectsService) {}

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
      await emit(
        tx,
        actor,
        'task.created',
        { id: task.id, projectId },
        {
          phase: input.phase,
          agentRole: input.agentRole,
          dependsOn: deps,
        },
      );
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
    const budget = await this.budgetOf(this.db(), projectId);
    return rows.map((r) => this.toDto(r, actor, budget));
  }

  async get(id: string, actor: Principal) {
    const row = await this.db().task.findUnique({ where: { id }, include: TASK_INCLUDE });
    if (!row) throw new NotFoundException('Không tìm thấy task');
    return this.toDto(row, actor, await this.budgetOf(this.db(), row.phase.projectId));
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
   * Bắn sự kiện lên task: quyết định bằng state machine dùng chung, ghi bằng
   * updateMany có điều kiện (status + attempt) để hai request đồng thời chỉ một cái thắng.
   */
  async transition(id: string, input: TransitionInput, actor: Principal) {
    await this.db().$transaction(async (tx) => {
      const task = await this.load(tx, id);
      const role = actorRole(actor);
      if (!role) throw new ForbiddenException('Vai trò chỉ đọc, không đổi trạng thái task');
      const ctx = await this.guardContext(tx, task);
      const d = decideTransition(task.status, input.event, role, ctx);
      if (!d.ok) {
        if (d.code === 'forbidden') throw new ForbiddenException(d.reason);
        throw new ConflictException(d.guard ? { message: d.reason, details: [d.guard] } : d.reason);
      }
      const attempt =
        d.attempt === 'increment' ? task.attempt + 1 : d.attempt === 'reset' ? 0 : task.attempt;
      const lastFailure: TaskFailure | null =
        input.event === 'fail' ? input.reason : d.attempt === 'reset' ? null : ctx.lastFailure;
      const { count } = await tx.task.updateMany({
        where: { id, status: task.status, attempt: task.attempt },
        data: { status: d.to, attempt, lastFailure },
      });
      if (count === 0) throw new ConflictException('Task vừa bị thay đổi bởi request khác');
      const payload = {
        event: input.event,
        from: task.status,
        to: d.to,
        attempt,
        ...(input.event === 'fail' ? { reason: lastFailure } : {}),
      };
      await emit(tx, actor, d.domainEvent, { id, projectId: task.phase.projectId }, payload);
      await writeAudit(tx, actor, 'task.transition', 'task', id, payload);
    });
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

  /** Tổng token đã dùng của dự án (lựa chọn 4a). */
  private async tokensUsed(tx: Tx, projectId: string): Promise<number> {
    const agg = await tx.agentRun.aggregate({
      where: { task: { phase: { projectId } } },
      _sum: { tokensIn: true, tokensOut: true },
    });
    return (agg._sum.tokensIn ?? 0) + (agg._sum.tokensOut ?? 0);
  }

  private async budgetOf(tx: Tx, projectId: string): Promise<Budget> {
    const project = await tx.project.findUniqueOrThrow({ where: { id: projectId } });
    return { limit: project.tokenBudget, used: await this.tokensUsed(tx, projectId) };
  }

  private async guardContext(tx: Tx, task: TaskRow): Promise<GuardContext> {
    return contextOf(task, await this.budgetOf(tx, task.phase.projectId));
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
