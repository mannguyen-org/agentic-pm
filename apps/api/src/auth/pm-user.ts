import { hash } from '@node-rs/argon2';
import type { PrismaClient } from '../generated/prisma/client.js';
import { encryptSecret } from './crypto.js';

export const MIN_PASSWORD_LENGTH = 12;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** argon2id, tham số mặc định của @node-rs/argon2 (19 MiB, t=2) theo khuyến nghị OWASP. */
export function hashPassword(password: string): Promise<string> {
  return hash(password);
}

export interface PmUserInput {
  email: string;
  password: string;
  totpSecret: string;
}

/**
 * Tạo hoặc đặt lại tài khoản PM (dùng bởi CLI pm-setup và test).
 * Đặt lại = đổi mật khẩu + TOTP, mở khoá, thu hồi mọi phiên đăng nhập cũ.
 */
export async function upsertPmUser(
  db: PrismaClient,
  input: PmUserInput,
  encryptionKey: string,
): Promise<{ id: string; created: boolean }> {
  if (input.password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Mật khẩu cần ít nhất ${MIN_PASSWORD_LENGTH} ký tự`);
  }
  const email = normalizeEmail(input.email);
  const data = {
    passwordHash: await hashPassword(input.password),
    totpSecretEnc: encryptSecret(input.totpSecret, encryptionKey),
    totpLastStep: null,
    failedAttempts: 0,
    lockedUntil: null,
  };
  const existing = await db.pmUser.findUnique({ where: { email } });
  if (existing) {
    await db.$transaction([
      db.pmUser.update({ where: { id: existing.id }, data }),
      db.authSession.updateMany({
        where: { userId: existing.id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    return { id: existing.id, created: false };
  }
  const user = await db.pmUser.create({ data: { email, ...data } });
  return { id: user.id, created: true };
}
