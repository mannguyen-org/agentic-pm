import {
  BadRequestException,
  ConflictException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import { toErrorResponse } from './http-exception.filter.js';

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('chi tiết nội bộ', { code, clientVersion: '7.10.1' });

describe('toErrorResponse: mọi lỗi cùng một dạng { error: { code, message, requestId } }', () => {
  it('HttpException giữ status và message', () => {
    expect(toErrorResponse(new NotFoundException('Không tìm thấy dự án'), 'r1')).toEqual({
      status: 404,
      body: { error: { code: 'NOT_FOUND', message: 'Không tìm thấy dự án', requestId: 'r1' } },
    });
  });

  it('lỗi validate dạng mảng → message chung + details', () => {
    const res = toErrorResponse(
      new BadRequestException(['name là bắt buộc', 'code quá dài']),
      'r2',
    );
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual({
      code: 'BAD_REQUEST',
      message: 'Dữ liệu không hợp lệ',
      details: ['name là bắt buộc', 'code quá dài'],
      requestId: 'r2',
    });
  });

  it('lỗi nghiệp vụ { message, details } → giữ message riêng + details (API-04 guard)', () => {
    const res = toErrorResponse(
      new ConflictException({ message: 'Còn task phụ thuộc', details: ['dependencies_approved'] }),
      'r5',
    );
    expect(res.body.error).toEqual({
      code: 'CONFLICT',
      message: 'Còn task phụ thuộc',
      details: ['dependencies_approved'],
      requestId: 'r5',
    });
  });

  it('HttpException tự tạo với status lạ vẫn có code', () => {
    const res = toErrorResponse(new HttpException('Chậm lại', 429), 'r3');
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('TOO_MANY_REQUESTS');
  });

  it('lỗi không lường trước → 500, không lộ chi tiết', () => {
    const res = toErrorResponse(new Error('mật khẩu db là abc'), 'r4');
    expect(res).toEqual({
      status: 500,
      body: { error: { code: 'INTERNAL_ERROR', message: 'Lỗi máy chủ', requestId: 'r4' } },
    });
  });

  it.each([
    ['P2002', 409, 'CONFLICT'],
    ['P2003', 409, 'CONFLICT'],
    ['P2025', 404, 'NOT_FOUND'],
  ])('lỗi Prisma %s → %i %s, không lộ message gốc', (code, status, errCode) => {
    const res = toErrorResponse(prismaError(code), 'r5');
    expect(res.status).toBe(status);
    expect(res.body.error.code).toBe(errCode);
    expect(res.body.error.message).not.toContain('chi tiết nội bộ');
  });

  it('lỗi Prisma khác → 500', () => {
    expect(toErrorResponse(prismaError('P1001'), 'r6').status).toBe(500);
  });
});
