import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  decryptSecret,
  isServiceToken,
  newRefreshToken,
  newServiceToken,
  sha256Hex,
} from './crypto.js';
import { ACCESS_TTL_S, signAccessToken, verifyAccessToken } from './jwt.js';
import type { Principal, ServiceRole } from './policy.js';
import { normalizeEmail } from './pm-user.js';
import { evaluateRefresh } from './refresh.js';
import { verifyTotp } from './totp.js';
import { actorOf, recordAudit } from '../common/audit.js';

export const WRONG_CREDENTIALS = 'Email, mật khẩu hoặc mã 2FA không đúng';
/** Phiên đăng nhập tuyệt đối 12 giờ (lựa chọn 3a). */
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MS = 15 * 60 * 1000;

export interface RequestContext {
  ip: string | null;
  userAgent: string | null;
}

export interface LoginResult {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  refreshExpiresAt: Date;
}

@Injectable()
export class AuthService {
  /** Hash giả để email không tồn tại vẫn tốn thời gian như email thật (chống dò email). */
  private readonly dummyHash: Promise<string> = hash('khong-phai-mat-khau-that');

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
  ) {}

  private db(): PrismaClient {
    if (!this.prisma.client) throw new ServiceUnavailableException('Chưa cấu hình database');
    return this.prisma.client;
  }

  /** API-07: người/dịch vụ đã đăng nhập gọi route không đủ quyền → để lại dấu vết. */
  async recordForbidden(principal: Principal, method: string, path: string): Promise<void> {
    await this.audit(actorOf(principal), 'auth.forbidden', 'route', null, { method, path });
  }

  private async audit(
    actor: string,
    action: string,
    entity: string,
    entityId: string | null,
    payload: Prisma.InputJsonObject,
  ): Promise<void> {
    await recordAudit(this.db(), { actor, action, entity, entityId, payload });
  }

  async login(
    input: { email: string; password: string; totp: string },
    ctx: RequestContext,
  ): Promise<LoginResult> {
    const db = this.db();
    const email = normalizeEmail(input.email);
    const user = await db.pmUser.findUnique({ where: { email } });
    const fail = async (reason: string, userId: string | null): Promise<never> => {
      await this.audit(`anonymous`, 'auth.login.failed', 'pm_user', userId, {
        email,
        reason,
        ip: ctx.ip,
        userAgent: ctx.userAgent,
      });
      throw new UnauthorizedException(WRONG_CREDENTIALS);
    };

    if (!user) {
      await verify(await this.dummyHash, input.password).catch(() => false);
      return fail('unknown_email', null);
    }
    const now = new Date();
    if (user.lockedUntil && user.lockedUntil > now) return fail('locked', user.id);

    const passwordOk = await verify(user.passwordHash, input.password).catch(() => false);
    const totp = verifyTotp(
      decryptSecret(user.totpSecretEnc, this.config.authEncryptionKey),
      input.totp,
      user.totpLastStep,
    );
    if (!passwordOk || !totp.ok) {
      const attempts = user.failedAttempts + 1;
      const lock = attempts >= MAX_FAILED_ATTEMPTS;
      await db.pmUser.update({
        where: { id: user.id },
        data: {
          failedAttempts: lock ? 0 : attempts,
          lockedUntil: lock ? new Date(now.getTime() + LOCK_MS) : user.lockedUntil,
        },
      });
      return fail(!passwordOk ? 'password' : 'totp', user.id);
    }

    await db.pmUser.update({
      where: { id: user.id },
      data: { failedAttempts: 0, lockedUntil: null, totpLastStep: totp.step, lastLoginAt: now },
    });
    const familyId = randomUUID();
    const refresh = newRefreshToken();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
    await db.authSession.create({
      data: {
        userId: user.id,
        familyId,
        tokenHash: refresh.hash,
        expiresAt,
        ip: ctx.ip,
        userAgent: ctx.userAgent,
      },
    });
    await this.audit(`pm:${email}`, 'auth.login.success', 'pm_user', user.id, {
      ip: ctx.ip,
      userAgent: ctx.userAgent,
    });
    return {
      accessToken: await signAccessToken(this.config.jwtSecret, { sub: user.id, sid: familyId }),
      expiresIn: ACCESS_TTL_S,
      refreshToken: refresh.token,
      refreshExpiresAt: expiresAt,
    };
  }

  async refresh(token: string | undefined, ctx: RequestContext): Promise<LoginResult> {
    if (!token) throw new UnauthorizedException('Cần đăng nhập lại');
    const db = this.db();
    const session = await db.authSession.findUnique({ where: { tokenHash: sha256Hex(token) } });
    const now = new Date();
    const decision = evaluateRefresh(session, now);
    if (decision === 'reused' && session) await this.revokeFamily(session.familyId, ctx, true);
    if (decision !== 'ok' || !session) throw new UnauthorizedException('Cần đăng nhập lại');

    const next = newRefreshToken();
    // Đánh dấu đã xoay có điều kiện: hai request dùng cùng token cùng lúc chỉ một cái thắng.
    const rotated = await db.authSession.updateMany({
      where: { id: session.id, rotatedAt: null, revokedAt: null },
      data: { rotatedAt: now },
    });
    if (rotated.count !== 1) {
      await this.revokeFamily(session.familyId, ctx, true);
      throw new UnauthorizedException('Cần đăng nhập lại');
    }
    await db.authSession.create({
      data: {
        userId: session.userId,
        familyId: session.familyId,
        tokenHash: next.hash,
        expiresAt: session.expiresAt,
        ip: ctx.ip,
        userAgent: ctx.userAgent,
      },
    });
    return {
      accessToken: await signAccessToken(this.config.jwtSecret, {
        sub: session.userId,
        sid: session.familyId,
      }),
      expiresIn: ACCESS_TTL_S,
      refreshToken: next.token,
      refreshExpiresAt: session.expiresAt,
    };
  }

  async logout(token: string | undefined, ctx: RequestContext): Promise<void> {
    if (!token || !this.prisma.client) return;
    const session = await this.db().authSession.findUnique({
      where: { tokenHash: sha256Hex(token) },
    });
    if (session) await this.revokeFamily(session.familyId, ctx, false);
  }

  private async revokeFamily(familyId: string, ctx: RequestContext, reuse: boolean): Promise<void> {
    await this.db().authSession.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.audit(
      'system',
      reuse ? 'auth.refresh.reuse' : 'auth.logout',
      'auth_session',
      familyId,
      {
        ip: ctx.ip,
        userAgent: ctx.userAgent,
      },
    );
  }

  /** Bearer → principal, null nếu token không hợp lệ/đã thu hồi. */
  async resolve(bearer: string): Promise<Principal | null> {
    if (isServiceToken(bearer)) {
      const db = this.db();
      const t = await db.serviceToken.findUnique({ where: { tokenHash: sha256Hex(bearer) } });
      if (!t || t.revokedAt) return null;
      await db.serviceToken.update({ where: { id: t.id }, data: { lastUsedAt: new Date() } });
      return { kind: 'service', id: t.id, role: t.role, name: t.name };
    }
    const claims = await verifyAccessToken(this.config.jwtSecret, bearer);
    if (!claims) return null;
    const db = this.db();
    const revoked = await db.authSession.count({
      where: { familyId: claims.sid, revokedAt: { not: null } },
    });
    if (revoked > 0) return null;
    const user = await db.pmUser.findUnique({ where: { id: claims.sub } });
    if (!user) return null;
    return { kind: 'user', id: user.id, role: 'pm', name: user.email };
  }

  async createServiceToken(
    input: { name: string; role: ServiceRole },
    actor: Principal,
  ): Promise<{ id: string; name: string; role: ServiceRole; token: string; createdAt: Date }> {
    const { token, hash: tokenHash } = newServiceToken();
    const t = await this.db().serviceToken.create({
      data: { name: input.name, role: input.role, tokenHash },
    });
    await this.audit(`pm:${actor.name}`, 'auth.token.create', 'service_token', t.id, {
      name: t.name,
      role: t.role,
    });
    return { id: t.id, name: t.name, role: t.role, token, createdAt: t.createdAt };
  }

  listServiceTokens() {
    return this.db().serviceToken.findMany({
      select: {
        id: true,
        name: true,
        role: true,
        createdAt: true,
        lastUsedAt: true,
        revokedAt: true,
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async revokeServiceToken(id: string, actor: Principal): Promise<void> {
    const db = this.db();
    const t = await db.serviceToken.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Không tìm thấy token');
    if (!t.revokedAt) {
      await db.serviceToken.update({ where: { id }, data: { revokedAt: new Date() } });
      await this.audit(`pm:${actor.name}`, 'auth.token.revoke', 'service_token', id, {
        name: t.name,
      });
    }
  }
}
