import type { Principal } from '../auth/policy.js';
import { actorOf } from '../common/audit.js';
import type { Prisma } from '../generated/prisma/client.js';

type Tx = Pick<Prisma.TransactionClient, 'domainEvent'>;

export interface DomainEventInput {
  type: string;
  aggregateType: 'task' | 'phase' | 'gate';
  aggregateId: string;
  projectId: string;
  payload?: Prisma.InputJsonObject;
}

/** Ghi domain event vào outbox trong cùng transaction (API-04, lựa chọn 1a). */
export async function emitEvent(tx: Tx, actor: Principal, e: DomainEventInput): Promise<void> {
  await tx.domainEvent.create({
    data: {
      type: e.type,
      aggregateType: e.aggregateType,
      aggregateId: e.aggregateId,
      projectId: e.projectId,
      payload: e.payload ?? {},
      actor: actorOf(actor),
    },
  });
}
