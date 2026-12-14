import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/** AES-256-GCM, định dạng `v1:<iv>:<tag>:<ciphertext>` (base64url). */
function keyOf(keyB64: string): Buffer {
  const key = Buffer.from(keyB64, 'base64');
  if (key.length !== 32) throw new Error('AUTH_ENCRYPTION_KEY phải là 32 byte');
  return key;
}

export function encryptSecret(plain: string, keyB64: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyOf(keyB64), iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv, tag, ct]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
    .join(':');
}

export function decryptSecret(enc: string, keyB64: string): string {
  const [v, iv, tag, ct] = enc.split(':');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('Dữ liệu mã hoá không hợp lệ');
  const decipher = createDecipheriv('aes-256-gcm', keyOf(keyB64), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString(
    'utf8',
  );
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

const SERVICE_PREFIX = 'apm_';

export function newServiceToken(): { token: string; hash: string } {
  const token = SERVICE_PREFIX + randomBytes(32).toString('base64url');
  return { token, hash: sha256Hex(token) };
}

export function isServiceToken(value: string): boolean {
  return value.startsWith(SERVICE_PREFIX);
}

export function newRefreshToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: sha256Hex(token) };
}
