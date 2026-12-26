import { isCorsOriginEntry } from './cors.js';
import { z } from 'zod';
import { GITHUB_LOGIN_RE } from '@agentic-pm/shared';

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
  /** Kho S3 (Garage, ADR-002). null = chưa cấu hình (preview): upload trả 503. */
  s3: S3Config | null;
  /** Hàng đợi BullMQ (RUN-01). null = chưa có REDIS_URL: không giao job cho runner. */
  queue: QueueConfig | null;
  /** GitHub App (GH-02, RUN-02). null = chưa có GITHUB_ORG: repo-access trả 503. */
  github: GithubConfig | null;
  /** REP-01: link trong báo cáo Telegram, ngân sách tháng (USD) để so. */
  report: ReportConfig;
}

export interface ReportConfig {
  /** URL gốc của PM Console, không có "/" cuối. */
  consoleUrl: string;
  monthlyBudgetUsd: number | null;
}

export interface GithubConfig {
  org: string;
  /** Có cả App ID + private key thì API tự xin installation token; thiếu thì chỉ dùng được bản giả (test). */
  app: { appId: string; privateKeyPem: string } | null;
  /** SKL-01: tên repo skills trong org (vd. agentic-pm-skills); null = không nạp skill. */
  skillsRepo: string | null;
  /** GH-03: repo template trong org (vd. project-template); null = không tự tạo repo dự án. */
  templateRepo: string | null;
  /** GH-03: login GitHub của PM, ghi vào CODEOWNERS; null = không có CODEOWNERS. */
  pmLogin: string | null;
  /** QA-01: base URL REST GitHub; null = https://api.github.com. */
  apiUrl: string | null;
}

export interface QueueConfig {
  redisUrl: string;
  /** Tiền tố key Redis của BullMQ (tách môi trường / test). */
  prefix: string;
  limits: { global: number; perProject: number };
  retryBackoffMs: number;
}

export interface S3Config {
  /** Endpoint nội bộ (mạng Docker) cho API đọc/xoá object. */
  endpoint: string;
  /** Endpoint public (https://s3-pm.<domain>) để ký presigned URL cho trình duyệt. */
  publicEndpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

/** Bốn biến S3 bắt buộc đi cùng nhau. */
const S3_REQUIRED = ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY', 'S3_SECRET_KEY'] as const;

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

const emptyToUndefined = (v: unknown) => (v === '' ? undefined : v);

const schema = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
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
      z.array(
        z
          .string()
          .refine(isCorsOriginEntry, 'phải là origin http(s) hoặc mẫu https://pm-pr-*.<domain>'),
      ),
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
    S3_ENDPOINT: z.preprocess(emptyToUndefined, z.url({ protocol: /^https?$/ }).optional()),
    S3_PUBLIC_ENDPOINT: z.preprocess(emptyToUndefined, z.url({ protocol: /^https?$/ }).optional()),
    S3_REGION: z.preprocess(emptyToUndefined, z.string().max(64).default('garage')),
    S3_BUCKET: z.preprocess(emptyToUndefined, z.string().max(63).optional()),
    S3_ACCESS_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
    S3_SECRET_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
    S3_FORCE_PATH_STYLE: z.preprocess(emptyToUndefined, z.enum(['true', 'false']).default('true')),
    GITHUB_ORG: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(/^[A-Za-z0-9-]{1,39}$/)
        .optional(),
    ),
    GITHUB_APP_ID: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(/^\d{1,20}$/)
        .optional(),
    ),
    GITHUB_APP_PRIVATE_KEY_B64: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .refine(
          (v) => Buffer.from(v, 'base64').toString('utf8').includes('PRIVATE KEY-----'),
          'phải là PEM mã hoá base64',
        )
        .optional(),
    ),
    GITHUB_TEMPLATE_REPO: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(/^[A-Za-z0-9._-]{1,100}$/, 'chỉ tên repo trong org, không kèm owner')
        .optional(),
    ),
    /** QA-01: đổi địa chỉ REST GitHub (GitHub giả trong E2E); trống = api.github.com. */
    GITHUB_API_URL: z.preprocess(emptyToUndefined, z.url({ protocol: /^https?$/ }).optional()),
    GITHUB_PM_LOGIN: z.preprocess(
      emptyToUndefined,
      z.string().regex(GITHUB_LOGIN_RE, 'login GitHub, không kèm @').optional(),
    ),
    SKILLS_REPO: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(/^[A-Za-z0-9._-]{1,100}$/, 'chỉ tên repo trong org, không kèm owner')
        .optional(),
    ),
    REDIS_URL: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(/^rediss?:\/\//, 'phải là URL redis:// hoặc rediss://')
        .optional(),
    ),
    QUEUE_PREFIX: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(/^[\w-]{1,50}$/)
        .default('apm'),
    ),
    QUEUE_GLOBAL_CONCURRENCY: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).max(50).default(4),
    ),
    QUEUE_PROJECT_CONCURRENCY: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).max(50).default(2),
    ),
    CONSOLE_URL: z.preprocess(
      emptyToUndefined,
      z
        .url({ protocol: /^https?$/ })
        .transform((u) => u.replace(/\/+$/, ''))
        .optional(),
    ),
    MONTHLY_BUDGET_USD: z.preprocess(emptyToUndefined, z.coerce.number().positive().optional()),
    QUEUE_RETRY_BACKOFF_MS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(0).max(86_400_000).default(600_000),
    ),
  })
  .superRefine((e, ctx) => {
    if ((e.GITHUB_APP_ID === undefined) !== (e.GITHUB_APP_PRIVATE_KEY_B64 === undefined)) {
      for (const k of ['GITHUB_APP_ID', 'GITHUB_APP_PRIVATE_KEY_B64'] as const) {
        if (e[k] === undefined)
          ctx.addIssue({ code: 'custom', path: [k], message: 'thiếu (cần đủ App ID + key)' });
      }
    }
    const present = S3_REQUIRED.filter((k) => e[k] !== undefined);
    if (present.length > 0 && present.length < S3_REQUIRED.length) {
      for (const k of S3_REQUIRED) {
        if (e[k] === undefined)
          ctx.addIssue({
            code: 'custom',
            path: [k],
            message: 'thiếu (cấu hình S3 phải đủ 4 biến)',
          });
      }
    }
  });

/** DOC-01: tên mọi biến môi trường API đọc (README phải liệt kê đủ, test env-docs kiểm). */
export const API_ENV_KEYS: readonly string[] = Object.keys(schema.shape);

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
    s3:
      e.S3_ENDPOINT && e.S3_BUCKET && e.S3_ACCESS_KEY && e.S3_SECRET_KEY
        ? {
            endpoint: e.S3_ENDPOINT,
            publicEndpoint: e.S3_PUBLIC_ENDPOINT ?? e.S3_ENDPOINT,
            region: e.S3_REGION,
            bucket: e.S3_BUCKET,
            accessKeyId: e.S3_ACCESS_KEY,
            secretAccessKey: e.S3_SECRET_KEY,
            forcePathStyle: e.S3_FORCE_PATH_STYLE === 'true',
          }
        : null,
    github: e.GITHUB_ORG
      ? {
          org: e.GITHUB_ORG,
          app:
            e.GITHUB_APP_ID && e.GITHUB_APP_PRIVATE_KEY_B64
              ? {
                  appId: e.GITHUB_APP_ID,
                  privateKeyPem: Buffer.from(e.GITHUB_APP_PRIVATE_KEY_B64, 'base64').toString(
                    'utf8',
                  ),
                }
              : null,
          skillsRepo: e.SKILLS_REPO ?? null,
          templateRepo: e.GITHUB_TEMPLATE_REPO ?? null,
          pmLogin: e.GITHUB_PM_LOGIN ?? null,
          apiUrl: e.GITHUB_API_URL ?? null,
        }
      : null,
    queue: e.REDIS_URL
      ? {
          redisUrl: e.REDIS_URL,
          prefix: e.QUEUE_PREFIX,
          limits: { global: e.QUEUE_GLOBAL_CONCURRENCY, perProject: e.QUEUE_PROJECT_CONCURRENCY },
          retryBackoffMs: e.QUEUE_RETRY_BACKOFF_MS,
        }
      : null,
    report: {
      // Mặc định: origin cụ thể đầu tiên trong CORS_ORIGINS (bỏ qua mẫu preview có *).
      consoleUrl:
        e.CONSOLE_URL ?? e.CORS_ORIGINS.find((o) => !o.includes('*')) ?? 'http://localhost:3000',
      monthlyBudgetUsd: e.MONTHLY_BUDGET_USD ?? null,
    },
  };
}
