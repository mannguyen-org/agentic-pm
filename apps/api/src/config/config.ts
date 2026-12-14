import { z } from 'zod';

/** Cấu hình API (API-01). Đọc một lần lúc khởi động, sai thì dừng app. */
export interface AppConfig {
  port: number;
  nodeEnv: 'development' | 'test' | 'production';
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  /** Không có ở preview: API chạy không DB, /health/ready trả 503. */
  databaseUrl: string | undefined;
  /** Origin của Console được gọi API (CORS). */
  corsOrigins: string[];
  /** Commit đang chạy (Coolify đặt SOURCE_COMMIT), để kiểm tra đúng bản deploy. */
  commit: string | null;
  /** Ký access JWT (API-02). ≥ 32 ký tự. */
  jwtSecret: string;
  /** Khoá AES-256-GCM (base64, 32 byte) mã hoá TOTP secret trong DB. */
  authEncryptionKey: string;
  /** Swagger /docs: mặc định tắt ở production, bật ở dev; preview bật bằng DOCS_ENABLED=true. */
  docsEnabled: boolean;
  /** Cookie refresh có cờ Secure (production). */
  cookieSecure: boolean;
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

const emptyToUndefined = (v: unknown) => (v === '' ? undefined : v);

const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^postgres(ql)?:\/\//, 'phải là URL postgres:// hoặc postgresql://')
      .optional(),
  ),
  CORS_ORIGINS: z.preprocess(
    (v) =>
      typeof v === 'string'
        ? v
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [],
    z.array(z.url({ protocol: /^https?$/ })),
  ),
  SOURCE_COMMIT: z.preprocess(emptyToUndefined, z.string().max(64).optional()),
  JWT_SECRET: z.string({ error: 'bắt buộc' }).min(32, 'cần ít nhất 32 ký tự'),
  AUTH_ENCRYPTION_KEY: z
    .string({ error: 'bắt buộc' })
    .refine(
      (v) => /^[A-Za-z0-9+/]+=*$/.test(v) && Buffer.from(v, 'base64').length === 32,
      'phải là base64 của đúng 32 byte',
    ),
  DOCS_ENABLED: z.preprocess(emptyToUndefined, z.enum(['true', 'false']).optional()),
});

export function loadConfig(env: Record<string, string | undefined>): AppConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    // Chỉ nêu tên biến và lý do, không in giá trị (có thể là secret).
    const lines = parsed.error.issues.map((i) => `- ${String(i.path[0])}: ${i.message}`);
    throw new ConfigError(`Cấu hình không hợp lệ:\n${lines.join('\n')}`);
  }
  const e = parsed.data;
  return {
    port: e.PORT,
    nodeEnv: e.NODE_ENV,
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.DATABASE_URL,
    corsOrigins: e.CORS_ORIGINS,
    commit: e.SOURCE_COMMIT ?? null,
    jwtSecret: e.JWT_SECRET,
    authEncryptionKey: e.AUTH_ENCRYPTION_KEY,
    docsEnabled: e.DOCS_ENABLED ? e.DOCS_ENABLED === 'true' : e.NODE_ENV !== 'production',
    cookieSecure: e.NODE_ENV === 'production',
  };
}
