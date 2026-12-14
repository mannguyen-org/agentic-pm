import type { Prisma } from '../generated/prisma/client.js';
import type { Principal } from '../auth/policy.js';

/** Tên người/dịch vụ ghi vào audit_log.actor: `pm:<email>` hoặc `<role>:<tên token>`. */
export function actorOf(p: Principal): string {
  return p.kind === 'user' ? `pm:${p.name}` : `${p.role}:${p.name}`;
}

type AuditDb = Pick<Prisma.TransactionClient, 'auditLog'>;

export async function writeAudit(
  db: AuditDb,
  actor: Principal,
  action: string,
  entity: string,
  entityId: string,
  payload: Prisma.InputJsonObject = {},
): Promise<void> {
  await db.auditLog.create({
    data: { actor: actorOf(actor), action, entity, entityId, payload },
  });
}
