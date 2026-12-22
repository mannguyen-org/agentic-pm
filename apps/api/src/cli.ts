import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { isSchedulerJob, SCHEDULER_JOBS } from '@agentic-pm/shared';
import { AppModule } from './app.module.js';
import { loadConfig } from './config/config.js';
import { SCHEDULER_ACTOR, SchedulerService } from './scheduler/scheduler.service.js';

/**
 * SCH-01: chạy một job theo lịch trong container pm-api (Coolify Scheduled Task):
 *   node dist/cli.js daily-run | rework-run | watchdog | nightly-scan
 * Dùng DB, Redis của chính container; không cần token. Mã thoát: 0 xong/bỏ qua, 1 lỗi, 2 sai cú pháp.
 */
export async function runCli(
  argv: readonly string[],
  env: Record<string, string | undefined>,
  print: (line: string) => void = (l) => console.log(l),
): Promise<number> {
  const job = argv[0] ?? '';
  if (!isSchedulerJob(job)) {
    print(`Cách dùng: node dist/cli.js <job>, job là một trong: ${SCHEDULER_JOBS.join(', ')}`);
    return 2;
  }
  const config = loadConfig(env);
  const ctx = await NestFactory.createApplicationContext(AppModule.forRoot(config), {
    logger: ['error', 'warn'],
  });
  try {
    const exec = await ctx.get(SchedulerService).run(job, SCHEDULER_ACTOR);
    print(
      `${job}: ${exec.status} ${JSON.stringify(exec.result ?? {})}${exec.error ? ` ${exec.error}` : ''}`,
    );
    return exec.status === 'failed' ? 1 : 0;
  } finally {
    await ctx.close();
  }
}

if (typeof require !== 'undefined' && require.main === module) {
  runCli(process.argv.slice(2), process.env)
    .then((code) => process.exit(code))
    .catch((err: unknown) => {
      console.error(err);
      process.exit(1);
    });
}
