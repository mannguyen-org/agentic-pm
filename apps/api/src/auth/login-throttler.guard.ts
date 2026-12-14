import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Request } from 'express';
import { clientIp } from './decorators.js';

/** Giới hạn đăng nhập theo IP thật (CF-Connecting-IP), 5 lần / 15 phút. */
@Injectable()
export class LoginThrottlerGuard extends ThrottlerGuard {
  protected override getTracker(req: Record<string, unknown>): Promise<string> {
    return Promise.resolve(clientIp(req as unknown as Request) ?? 'unknown');
  }
}
