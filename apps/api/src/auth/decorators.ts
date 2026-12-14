import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import type { ApiRole, Principal } from './policy.js';

export const IS_PUBLIC = 'auth:isPublic';
export const ROLES = 'auth:roles';

/** Route không cần đăng nhập. Mặc định mọi route đều cần. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Role được gọi route. Không khai báo = chỉ PM. Reporter luôn chỉ được GET. */
export const Roles = (...roles: ApiRole[]) => SetMetadata(ROLES, roles);

export type AuthedRequest = Request & { principal?: Principal };

export const CurrentPrincipal = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  const req = ctx.switchToHttp().getRequest<AuthedRequest>();
  return req.principal;
});

/** IP client: Cloudflare đặt CF-Connecting-IP (ADR-003), không có thì lấy IP kết nối. */
export function clientIp(req: Request): string | null {
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.length > 0 && cf.length <= 64) return cf;
  return req.ip ?? null;
}
