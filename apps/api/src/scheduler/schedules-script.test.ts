import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JOB_CRON, SCHEDULER_JOBS } from '@agentic-pm/shared';
import { describe, expect, it } from 'vitest';

/** Script tạo Coolify Scheduled Tasks (bash) phải khớp JOB_CRON của shared. */
describe('SCH-01 · infra/coolify/sch-01-schedules.sh', () => {
  const script = readFileSync(
    resolve(__dirname, '../../../../infra/coolify/sch-01-schedules.sh'),
    'utf8',
  );
  const entries = [...script.matchAll(/^\s+"([a-z-]+)\|([^"]+)"$/gm)].map((m) => [m[1], m[2]]);

  it('đủ 4 job, đúng cron', () => {
    expect(Object.fromEntries(entries)).toEqual(JOB_CRON);
    expect(entries.map(([j]) => j)).toEqual([...SCHEDULER_JOBS]);
  });

  it('chạy đúng CLI trong container pm-api', () => {
    expect(script).toContain('CMD="node dist/cli.js $NAME"');
  });
});
