import {
  buildPhaseTasks,
  decideTransition,
  type AgentRole,
  type PhaseCode,
} from '@agentic-pm/shared';
import type { Principal } from '../auth/policy.js';
import { writeAudit } from '../common/audit.js';
import type { Prisma } from '../generated/prisma/client.js';
import { projectBudget } from './budget.js';
import { emitEvent } from './outbox.js';

type Tx = Prisma.TransactionClient;

export interface NewTask {
  title: string;
  description?: string;
  agentRole: AgentRole;
  skill: string;
  inputRefs: string[];
  /** Chỉ số các task đứng trước trong cùng lô. */
  dependsOn: number[];
}

export interface PhaseRef {
  id: string;
  code: PhaseCode;
  projectId: string;
}

/**
 * Tạo một lô task trong phase (đang active) rồi thử đưa vào hàng đợi (lựa chọn 2a):
 * task nào qua guard thì `queued`, task còn chờ phụ thuộc thì giữ `draft`.
 */
export async function insertTasks(
  tx: Tx,
  actor: Principal,
  phase: PhaseRef,
  tasks: readonly NewTask[],
  opts: { queue?: boolean } = {},
): Promise<string[]> {
  const ids: string[] = [];
  for (const t of tasks) {
    const row = await tx.task.create({
      data: {
        phaseId: phase.id,
        title: t.title,
        description: t.description ?? '',
        agentRole: t.agentRole,
        skill: t.skill,
        inputRefs: t.inputRefs,
        dependsOn: { create: t.dependsOn.map((i) => ({ dependsOnId: ids[i] ?? '' })) },
      },
    });
    ids.push(row.id);
    const ref = { aggregateType: 'task', aggregateId: row.id, projectId: phase.projectId } as const;
    await emitEvent(tx, actor, {
      ...ref,
      type: 'task.created',
      payload: { phase: phase.code, agentRole: t.agentRole, source: 'template' },
    });
    await writeAudit(tx, actor, 'task.create', 'task', row.id, {
      projectId: phase.projectId,
      title: t.title,
    });
  }

  if (opts.queue === false) return ids;
  const budget = await projectBudget(tx, phase.projectId);
  for (const [i, t] of tasks.entries()) {
    const d = decideTransition('draft', 'queue', 'pm', {
      attempt: 0,
      lastFailure: null,
      dependencies: t.dependsOn.length > 0 ? ['draft'] : [],
      phaseStatus: 'active',
      budget,
    });
    if (!d.ok) continue;
    const id = ids[i] ?? '';
    await tx.task.update({ where: { id }, data: { status: d.to } });
    const payload = { event: 'queue', from: 'draft', to: d.to, attempt: 0 };
    await emitEvent(tx, actor, {
      type: d.domainEvent,
      aggregateType: 'task',
      aggregateId: id,
      projectId: phase.projectId,
      payload,
    });
    await writeAudit(tx, actor, 'task.transition', 'task', id, payload);
  }
  return ids;
}

/** Sinh task mặc định của phase theo PHASE_TEMPLATES (API-05). */
export async function generatePhaseTasks(
  tx: Tx,
  actor: Principal,
  phase: PhaseRef,
  opts: { queue?: boolean } = {},
): Promise<string[]> {
  const specs = buildPhaseTasks(phase.code);
  const keys = specs.map((s) => s.key);
  return insertTasks(
    tx,
    actor,
    phase,
    specs.map((s) => ({
      title: s.title,
      agentRole: s.agentRole,
      skill: s.skill,
      inputRefs: s.inputRefs,
      dependsOn: s.dependsOnKeys.map((k) => keys.indexOf(k)),
    })),
    opts,
  );
}
