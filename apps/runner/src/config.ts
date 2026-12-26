import { z } from 'zod';

/** Cấu hình runner (RUN-02). Đọc một lần lúc khởi động, sai thì dừng. */
export interface RunnerConfig {
  /** Orchestrator API nội bộ, ví dụ http://pm-api:3001. */
  apiUrl: string;
  /** Service token role runner (API-02). */
  runnerToken: string;
  redisUrl: string;
  /** Phải trùng QUEUE_PREFIX của API. */
  queuePrefix: string;
  workspacesDir: string;
  runnerId: string;
  /** RUN-05: 1 replica, concurrency 1. */
  concurrency: number;
  claude: { bin: string; auth: ClaudeAuth };
  /** RUN-05 (4a): ngưỡng % đĩa /workspaces: cảnh báo, từ chối job. */
  disk: { warnPct: number; refusePct: number };
  /** RUN-05: proxy egress (HTTPS_PROXY); null khi chạy ngoài sandbox (dev, test). */
  proxy: string | null;
}

/** 2c: subscription (OAuth token từ `claude setup-token`) hoặc API key, đúng một loại. */
export interface ClaudeAuth {
  kind: 'oauth' | 'api_key';
  value: string;
}

const empty = (v: unknown) => (v === '' ? undefined : v);

const schema = z.object({
  API_URL: z.url({ protocol: /^https?$/ }),
  RUNNER_TOKEN: z.preprocess(empty, z.string({ error: 'bắt buộc' }).min(1)),
  REDIS_URL: z.preprocess(empty, z.string({ error: 'bắt buộc' }).regex(/^rediss?:\/\//)),
  QUEUE_PREFIX: z.preprocess(
    empty,
    z
      .string()
      .regex(/^[\w-]{1,50}$/)
      .default('apm'),
  ),
  WORKSPACES_DIR: z.preprocess(
    empty,
    z.string().startsWith('/', 'phải là đường dẫn tuyệt đối').default('/workspaces'),
  ),
  RUNNER_ID: z.preprocess(
    empty,
    z
      .string()
      .regex(/^[\w.-]{1,100}$/)
      .optional(),
  ),
  HOSTNAME: z.preprocess(empty, z.string().max(100).optional()),
  RUNNER_CONCURRENCY: z.preprocess(empty, z.coerce.number().int().min(1).max(8).default(1)),
  CLAUDE_BIN: z.preprocess(empty, z.string().default('claude')),
  CLAUDE_CODE_OAUTH_TOKEN: z.preprocess(empty, z.string().optional()),
  ANTHROPIC_API_KEY: z.preprocess(empty, z.string().optional()),
  DISK_WARN_PCT: z.preprocess(empty, z.coerce.number().min(1).max(99).default(80)),
  DISK_REFUSE_PCT: z.preprocess(empty, z.coerce.number().min(1).max(100).default(90)),
  HTTPS_PROXY: z.preprocess(empty, z.url({ protocol: /^https?$/ }).optional()),
  https_proxy: z.preprocess(empty, z.url({ protocol: /^https?$/ }).optional()),
});

/** DOC-01: tên mọi biến môi trường runner đọc (README phải liệt kê đủ, test env-docs kiểm). */
export const RUNNER_ENV_KEYS: readonly string[] = Object.keys(schema.shape);

export function loadRunnerConfig(env: Record<string, string | undefined>): RunnerConfig {
  const r = schema.safeParse(env);
  if (!r.success) {
    // Chỉ nêu tên biến và lý do, không in giá trị (có thể là secret).
    const lines = r.error.issues.map((i) => `- ${String(i.path[0])}: ${i.message}`);
    throw new Error(`Cấu hình runner không hợp lệ:\n${lines.join('\n')}`);
  }
  const e = r.data;
  if (e.CLAUDE_CODE_OAUTH_TOKEN && e.ANTHROPIC_API_KEY) {
    throw new Error(
      'Cấu hình runner không hợp lệ: chỉ đặt một trong CLAUDE_CODE_OAUTH_TOKEN hoặc ANTHROPIC_API_KEY',
    );
  }
  const auth: ClaudeAuth | null = e.CLAUDE_CODE_OAUTH_TOKEN
    ? { kind: 'oauth', value: e.CLAUDE_CODE_OAUTH_TOKEN }
    : e.ANTHROPIC_API_KEY
      ? { kind: 'api_key', value: e.ANTHROPIC_API_KEY }
      : null;
  if (e.DISK_WARN_PCT >= e.DISK_REFUSE_PCT) {
    throw new Error('Cấu hình runner không hợp lệ:\n- DISK_WARN_PCT: phải nhỏ hơn DISK_REFUSE_PCT');
  }
  if (!auth) {
    throw new Error(
      'Cấu hình runner không hợp lệ: cần CLAUDE_CODE_OAUTH_TOKEN (subscription) hoặc ANTHROPIC_API_KEY',
    );
  }
  return {
    apiUrl: e.API_URL,
    runnerToken: e.RUNNER_TOKEN,
    redisUrl: e.REDIS_URL,
    queuePrefix: e.QUEUE_PREFIX,
    workspacesDir: e.WORKSPACES_DIR,
    runnerId: e.RUNNER_ID ?? e.HOSTNAME ?? 'runner',
    concurrency: e.RUNNER_CONCURRENCY,
    claude: { bin: e.CLAUDE_BIN, auth },
    disk: { warnPct: e.DISK_WARN_PCT, refusePct: e.DISK_REFUSE_PCT },
    proxy: e.HTTPS_PROXY ?? e.https_proxy ?? null,
  };
}
