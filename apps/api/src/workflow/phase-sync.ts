import { isPhaseComplete } from '@agentic-pm/shared';
import type { Principal } from '../auth/policy.js';
import type { Prisma } from '../generated/prisma/client.js';
import { emitEvent } from './outbox.js';

type Tx = Prisma.TransactionClient;

/** Khoá dòng phase tới cuối transaction để các thay đổi trên phase chạy tuần tự. */
export async function lockPhase(tx: Tx, phaseId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "phase" WHERE id = ${phaseId}::uuid FOR UPDATE`;
}

/**
 * Sau khi một task của phase thành approved/rejected: nếu mọi task đã xong và phase có gate
 * thì phase chuyển active → awaiting_gate (khoá phase, chờ PM duyệt gate).
 */
export async function syncPhaseAfterTask(tx: Tx, actor: Principal, phaseId: string): Promise<void> {
  await lockPhase(tx, phaseId);
  const phase = await tx.phase.findUniqueOrThrow({
    where: { id: phaseId },
    include: { gate: { select: { id: true } }, tasks: { select: { status: true } } },
  });
  if (phase.status !== 'active' || !phase.gate) return;
  if (!isPhaseComplete(phase.tasks.map((t) => t.status))) return;
  await tx.phase.update({ where: { id: phaseId }, data: { status: 'awaiting_gate' } });
  await emitEvent(tx, actor, {
    type: 'phase.awaiting_gate',
    aggregateType: 'phase',
    aggregateId: phaseId,
    projectId: phase.projectId,
    payload: { phase: phase.code },
  });
}
