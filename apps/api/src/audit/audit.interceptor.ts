import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { concatMap, type Observable } from 'rxjs';
import type { AuthedRequest } from '../auth/decorators.js';
import { actorOf } from '../common/audit.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { isAudited, requestMeta } from './context.js';

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Dự án của route: tham số :projectId, hoặc :id khi route là /projects/:id[...]. */
function projectOf(route: string, params: Record<string, string>): string | null {
  if (params['projectId']) return params['projectId'];
  if (route.startsWith('/projects/:id') && params['id']) return params['id'];
  return null;
}

/**
 * Lưới an toàn của API-07: request ghi dữ liệu thành công của người/dịch vụ đã đăng nhập mà
 * handler không ghi dòng audit nghiệp vụ nào (route mới quên gọi writeAudit) → ghi `http.<method>`.
 * Ghi trước khi trả response, nên không có hành động ghi nào lọt khỏi audit.
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    return next.handle().pipe(
      concatMap(async (value: unknown) => {
        await this.fallback(req);
        return value;
      }),
    );
  }

  private async fallback(req: AuthedRequest): Promise<void> {
    const db = this.prisma.client;
    if (!db || !req.principal || !WRITE_METHODS.has(req.method) || isAudited()) return;
    const route = (req.route as { path: string }).path;
    await db.auditLog.create({
      data: {
        actor: actorOf(req.principal),
        action: `http.${req.method.toLowerCase()}`,
        entity: 'route',
        entityId: route,
        projectId: projectOf(route, req.params as Record<string, string>),
        ...requestMeta(req),
        payload: { method: req.method, path: req.originalUrl },
      },
    });
  }
}
