/** Lưới an toàn API-07: route ghi dữ liệu thành công mà chưa ghi audit nghiệp vụ → dòng http.*. */
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuditInterceptor } from './audit.interceptor.js';
import { markAudited, runWithAuditContext } from './context.js';

const PID = '01900000-0000-7000-8000-000000000001';

function setup(opts: { db?: boolean } = {}) {
  const create = vi.fn().mockResolvedValue({});
  const prisma = { client: opts.db === false ? null : { auditLog: { create } } };
  const interceptor = new AuditInterceptor(prisma as unknown as PrismaService);
  return { create, interceptor };
}

function req(over: Record<string, unknown> = {}) {
  return {
    method: 'POST',
    originalUrl: `/projects/${PID}/things`,
    route: { path: '/projects/:projectId/things' },
    params: { projectId: PID },
    headers: { 'cf-connecting-ip': '203.0.113.5' },
    ip: '10.0.0.1',
    id: 'req-1',
    principal: { kind: 'user', id: 'u1', role: 'pm', name: 'pm@example.com' },
    ...over,
  };
}

async function run(
  interceptor: AuditInterceptor,
  r: ReturnType<typeof req>,
  during: () => void = () => undefined,
) {
  const ctx = { switchToHttp: () => ({ getRequest: () => r }) } as unknown as ExecutionContext;
  const next: CallHandler = {
    handle: () => {
      during();
      return of({ ok: true });
    },
  };
  return runWithAuditContext(r as never, () => lastValueFrom(interceptor.intercept(ctx, next)));
}

describe('AuditInterceptor', () => {
  it('POST thành công, chưa có audit nghiệp vụ → ghi http.post kèm IP, requestId, dự án', async () => {
    const { create, interceptor } = setup();
    await expect(run(interceptor, req())).resolves.toEqual({ ok: true });
    expect(create).toHaveBeenCalledWith({
      data: {
        actor: 'pm:pm@example.com',
        action: 'http.post',
        entity: 'route',
        entityId: '/projects/:projectId/things',
        projectId: PID,
        ip: '203.0.113.5',
        requestId: 'req-1',
        payload: { method: 'POST', path: `/projects/${PID}/things` },
      },
    });
  });

  it('route /projects/:id lấy dự án từ :id; route khác không gắn dự án', async () => {
    const { create, interceptor } = setup();
    await run(
      interceptor,
      req({ method: 'PATCH', route: { path: '/projects/:id' }, params: { id: PID } }),
    );
    expect(create.mock.calls[0]?.[0].data).toMatchObject({ action: 'http.patch', projectId: PID });

    await run(
      interceptor,
      req({ method: 'DELETE', route: { path: '/x/:id' }, params: { id: PID } }),
    );
    expect(create.mock.calls[1]?.[0].data).toMatchObject({
      action: 'http.delete',
      projectId: null,
    });
  });

  it('đã có audit nghiệp vụ trong request → không ghi thêm', async () => {
    const { create, interceptor } = setup();
    await run(interceptor, req(), () => markAudited());
    expect(create).not.toHaveBeenCalled();
  });

  it('GET, route công khai (không principal) hoặc chưa cấu hình DB → không ghi', async () => {
    const { create, interceptor } = setup();
    await run(interceptor, req({ method: 'GET' }));
    await run(interceptor, req({ principal: undefined }));
    expect(create).not.toHaveBeenCalled();

    const noDb = setup({ db: false });
    await expect(run(noDb.interceptor, req())).resolves.toEqual({ ok: true });
  });
});
