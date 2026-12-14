import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';
import { clientIp } from '../auth/decorators.js';

/**
 * Ngữ cảnh audit theo request (API-07): mọi dòng audit ghi trong request tự mang IP client
 * (CF-Connecting-IP, ADR-003) và X-Request-Id, không phải truyền tay qua service.
 */
interface AuditContext {
  req: Request;
  audited: boolean;
}

const store = new AsyncLocalStorage<AuditContext>();

export function runWithAuditContext<T>(req: Request, fn: () => T): T {
  return store.run({ req, audited: false }, fn);
}

/** Middleware Express: mở ngữ cảnh audit cho phần còn lại của request. */
export function auditContextMiddleware(req: Request, _res: Response, next: NextFunction): void {
  runWithAuditContext(req, next);
}

/** IP và requestId của request hiện tại (null khi ghi ngoài request, ví dụ CLI). */
export function requestMeta(req: Request | undefined = store.getStore()?.req): {
  ip: string | null;
  requestId: string | null;
} {
  if (!req) return { ip: null, requestId: null };
  const id = (req as Request & { id?: unknown }).id;
  return { ip: clientIp(req), requestId: typeof id === 'string' ? id : null };
}

/** Đánh dấu request đã ghi audit nghiệp vụ → interceptor không ghi dòng http.* dự phòng. */
export function markAudited(): void {
  const ctx = store.getStore();
  if (ctx) ctx.audited = true;
}

export function isAudited(): boolean {
  return store.getStore()?.audited ?? false;
}
