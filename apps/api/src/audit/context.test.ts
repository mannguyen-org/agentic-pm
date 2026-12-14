import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { isAudited, markAudited, requestMeta, runWithAuditContext } from './context.js';

describe('ngữ cảnh audit', () => {
  it('ngoài request (CLI, job): không có IP/requestId, markAudited không làm gì', () => {
    markAudited();
    expect(isAudited()).toBe(false);
    expect(requestMeta()).toEqual({ ip: null, requestId: null });
  });

  it('trong request: IP lấy CF-Connecting-IP, requestId chỉ nhận chuỗi', () => {
    const req = {
      headers: { 'cf-connecting-ip': '203.0.113.1' },
      ip: '10.0.0.2',
    } as unknown as Request;
    runWithAuditContext(req, () => {
      expect(requestMeta()).toEqual({ ip: '203.0.113.1', requestId: null });
      expect(isAudited()).toBe(false);
      markAudited();
      expect(isAudited()).toBe(true);
    });
  });
});
