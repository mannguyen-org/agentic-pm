import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Prisma } from '../generated/prisma/client.js';

export interface ErrorBody {
  error: { code: string; message: string; details?: unknown[]; requestId: string };
}

/** Mã lỗi dạng NOT_FOUND từ HTTP status (lấy tên trong enum HttpStatus). */
function codeOf(status: number): string {
  const name = Object.entries(HttpStatus).find(([, v]) => v === status)?.[0];
  return name ?? 'ERROR';
}

const PRISMA_STATUS: Record<string, { status: number; message: string }> = {
  P2002: { status: 409, message: 'Dữ liệu bị trùng' },
  P2003: { status: 409, message: 'Dữ liệu đang được tham chiếu hoặc tham chiếu không tồn tại' },
  P2025: { status: 404, message: 'Không tìm thấy dữ liệu' },
};

function body(status: number, message: string, requestId: string, details?: unknown[]): ErrorBody {
  return {
    error: { code: codeOf(status), message, ...(details ? { details } : {}), requestId },
  };
}

/** Chuyển mọi lỗi về một định dạng. Lỗi 500 không lộ chi tiết ra ngoài (đã ghi log). */
export function toErrorResponse(
  exception: unknown,
  requestId: string,
): { status: number; body: ErrorBody } {
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const res = exception.getResponse();
    const raw = typeof res === 'object' && res !== null && 'message' in res ? res.message : res;
    if (Array.isArray(raw)) {
      return { status, body: body(status, 'Dữ liệu không hợp lệ', requestId, raw) };
    }
    const details =
      typeof res === 'object' && res !== null && 'details' in res && Array.isArray(res.details)
        ? (res.details as unknown[])
        : undefined;
    return {
      status,
      body: body(status, typeof raw === 'string' ? raw : exception.message, requestId, details),
    };
  }
  if (exception instanceof Prisma.PrismaClientKnownRequestError) {
    const mapped = PRISMA_STATUS[exception.code];
    if (mapped)
      return { status: mapped.status, body: body(mapped.status, mapped.message, requestId) };
  }
  const status = HttpStatus.INTERNAL_SERVER_ERROR;
  return {
    status,
    body: { error: { code: 'INTERNAL_ERROR', message: 'Lỗi máy chủ', requestId } },
  };
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exception');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request & { id?: unknown }>();
    const res = ctx.getResponse<Response>();
    const requestId = typeof req.id === 'string' ? req.id : '';
    const { status, body: payload } = toErrorResponse(exception, requestId);
    if (status >= 500) {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    }
    res.status(status).json(payload);
  }
}
