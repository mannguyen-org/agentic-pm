/** Helper cho test e2e: token PM/dịch vụ không qua đăng nhập TOTP, kho S3 giả trong RAM. */
import { createHash, randomUUID } from 'node:crypto';
import { signAccessToken } from '../auth/jwt.js';
import { newServiceToken } from '../auth/crypto.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { ObjectRead, ObjectStat, ObjectStorage } from '../storage/object-storage.js';

/** Access token PM hợp lệ (user thật trong DB, family chưa thu hồi). */
export async function pmBearer(db: PrismaClient, jwtSecret: string): Promise<string> {
  const email = `pm-${randomUUID().slice(0, 8)}@example.com`;
  const user = await db.pmUser.create({
    data: { email, passwordHash: 'x', totpSecretEnc: 'x' },
  });
  return signAccessToken(jwtSecret, { sub: user.id, sid: randomUUID() });
}

export async function serviceBearer(
  db: PrismaClient,
  role: 'scheduler' | 'runner' | 'reporter',
): Promise<string> {
  const { token, hash } = newServiceToken();
  await db.serviceToken.create({
    data: { name: `${role}-${randomUUID().slice(0, 8)}`, role, tokenHash: hash },
  });
  return token;
}

/** Kho giả: presign trả URL fake://, test "upload" bằng put(). */
export class FakeStorage implements ObjectStorage {
  readonly objects = new Map<string, { body: Buffer; contentType: string }>();
  readonly removed: string[] = [];

  presignPut(key: string, contentType: string, expiresS: number): Promise<string> {
    return Promise.resolve(
      `https://fake-s3.test/b/${key}?ct=${encodeURIComponent(contentType)}&exp=${expiresS}`,
    );
  }
  presignGet(key: string, downloadName: string, expiresS: number): Promise<string> {
    return Promise.resolve(
      `https://fake-s3.test/b/${key}?dl=${encodeURIComponent(downloadName)}&exp=${expiresS}`,
    );
  }
  stat(key: string): Promise<ObjectStat | null> {
    const o = this.objects.get(key);
    if (!o) return Promise.resolve(null);
    return Promise.resolve({
      size: o.body.length,
      contentType: o.contentType,
      sha256: createHash('sha256').update(o.body).digest('hex'),
    });
  }
  remove(key: string): Promise<void> {
    this.objects.delete(key);
    this.removed.push(key);
    return Promise.resolve();
  }
  read(key: string, maxBytes: number): Promise<ObjectRead | null> {
    const o = this.objects.get(key);
    if (!o) return Promise.resolve(null);
    const body = o.body.length > maxBytes ? null : o.body;
    return Promise.resolve({ size: o.body.length, contentType: o.contentType, body });
  }
  /** Mô phỏng trình duyệt PUT lên presigned URL. */
  putFromUrl(url: string, body: Buffer, contentType: string): void {
    const key = decodeURIComponent(new URL(url).pathname.replace(/^\/b\//, ''));
    this.objects.set(key, { body, contentType });
  }
}
