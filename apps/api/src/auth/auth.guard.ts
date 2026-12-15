import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthService } from './auth.service.js';
import { type AuthedRequest, IS_PUBLIC, ROLES } from './decorators.js';
import { type ApiRole, authorize } from './policy.js';

/** Guard toàn cục: mặc định chặn, chỉ @Public() mới vào không cần token. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC, targets);
    const roles = this.reflector.getAllAndOverride<ApiRole[] | undefined>(ROLES, targets);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization;
    const bearer = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const principal = bearer ? await this.auth.resolve(bearer) : null;

    const decision = authorize(principal, roles ? { roles } : {}, req.method);
    if (decision === 'unauthenticated') throw new UnauthorizedException('Cần đăng nhập');
    if (decision === 'forbidden') {
      if (principal) await this.auth.recordForbidden(principal, req.method, req.originalUrl);
      throw new ForbiddenException('Không đủ quyền');
    }
    if (principal) req.principal = principal;
    return true;
  }
}
