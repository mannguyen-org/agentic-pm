import type { Prisma } from '../generated/prisma/client.js';
import type { Principal } from '../auth/policy.js';
import { markAudited, requestMeta } from '../audit/context.js';

/** Tên người/dịch vụ ghi vào audit_log.actor: `pm:<email>` hoặc `<role>:<tên token>`. */
export function actorOf(p: Principal): string {
  return p.kind === 'user' ? `pm:${p.name}` : `${p.role}:${p.name}`;
}

type AuditDb = Pick<Prisma.TransactionClient, 'auditLog'>;

export interface AuditRow {
  actor: string;
  action: string;
  entity: string;
  entityId: string | null;
  payload?: Prisma.InputJsonObject;
  /** Bỏ trống thì DB tự suy ra theo entity (trigger audit_log_fill_project). */
  projectId?: string | null;
}

/** Ghi một dòng audit, tự gắn IP + requestId của request hiện tại (API-07). */
export async function recordAudit(db: AuditDb, row: AuditRow): Promise<void> {
  await db.auditLog.create({
    data: { ...row, payload: row.payload ?? {}, ...requestMeta() },
  });
  markAudited();
}

export async function writeAudit(
  db: AuditDb,
  actor: Principal,
  action: string,
  entity: string,
  entityId: string,
  payload: Prisma.InputJsonObject = {},
): Promise<void> {
  await recordAudit(db, { actor: actorOf(actor), action, entity, entityId, payload });
}
