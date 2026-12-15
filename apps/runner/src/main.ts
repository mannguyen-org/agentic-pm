import { type AgentJob, agentJobSchema, QUEUE_NAME, runChannels } from '@agentic-pm/shared';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { type ApiClient, createApiClient } from './api-client.js';
import { loadRunnerConfig, type RunnerConfig } from './config.js';
import { createCancelWatcher } from './cancel.js';
import { claudeExecutor, type Executor } from './executor.js';
import { createHeartbeat } from './heartbeat.js';
import { runJob } from './run-job.js';

export interface RunnerOverrides {
  api?: ApiClient;
  executor?: Executor;
  /** Chu kỳ gửi log (mặc định 500 ms). */
  flushMs?: number | undefined;
}

/** Khởi động worker BullMQ + heartbeat. Trả hàm đóng gọn (SIGTERM). */
export async function startRunner(
  cfg: RunnerConfig,
  overrides: RunnerOverrides = {},
): Promise<{ close(): Promise<void> }> {
  const log = (msg: string) => console.log(`[runner ${cfg.runnerId}] ${msg}`);
  const api = overrides.api ?? createApiClient({ apiUrl: cfg.apiUrl, token: cfg.runnerToken });
  const redis = new Redis(cfg.redisUrl, { maxRetriesPerRequest: null });
  const heartbeat = createHeartbeat({ redis, prefix: cfg.queuePrefix, runnerId: cfg.runnerId });
  await heartbeat.start();
  const cancels = await createCancelWatcher({
    redisUrl: cfg.redisUrl,
    channel: runChannels(cfg.queuePrefix).cancel,
    log,
  });
  const executor =
    overrides.executor ?? claudeExecutor({ bin: cfg.claude.bin, auth: cfg.claude.auth });

  const worker = new Worker<AgentJob>(
    QUEUE_NAME,
    (job) =>
      runJob(agentJobSchema.parse(job.data), job.id ?? job.name, {
        api,
        workspacesDir: cfg.workspacesDir,
        heartbeat,
        executor,
        log,
        cancels,
        secrets: [cfg.claude.auth.value, cfg.runnerToken],
        flushMs: overrides.flushMs,
      }),
    { connection: redis, prefix: cfg.queuePrefix, concurrency: cfg.concurrency },
  );
  worker.on('failed', (job, err) => log(`job ${job?.id ?? '?'} lỗi: ${err.message}`));
  log(
    `sẵn sàng: queue ${cfg.queuePrefix}:${QUEUE_NAME}, concurrency ${cfg.concurrency}, Claude ${cfg.claude.auth.kind}`,
  );

  return {
    async close() {
      await worker.close();
      await heartbeat.stop();
      await cancels.close();
      redis.disconnect();
    },
  };
}

/* c8 ignore start -- điểm vào tiến trình */
if (import.meta.url === `file://${process.argv[1]}`) {
  const runner = await startRunner(loadRunnerConfig(process.env));
  for (const sig of ['SIGTERM', 'SIGINT'] as const) {
    process.once(sig, () => void runner.close().then(() => process.exit(0)));
  }
}
/* c8 ignore stop */
