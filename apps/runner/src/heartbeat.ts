import { HEARTBEAT_INTERVAL_MS, HEARTBEAT_TTL_S, heartbeatKeys } from '@agentic-pm/shared';
import type { Redis } from 'ioredis';

export interface Heartbeat {
  start(): Promise<void>;
  /** Task đang chạy (null khi rảnh); ghi ngay ở nhịp kế tiếp. */
  setRun(taskId: string | null): void;
  stop(): Promise<void>;
}

/** Heartbeat lên Redis (3a): key runner + key run hiện tại, TTL 90 giây, làm mới mỗi 30 giây. */
export function createHeartbeat(o: {
  redis: Pick<Redis, 'set' | 'del'>;
  prefix: string;
  runnerId: string;
  intervalMs?: number;
  ttlS?: number;
}): Heartbeat {
  const keys = heartbeatKeys(o.prefix);
  const ttl = o.ttlS ?? HEARTBEAT_TTL_S;
  let taskId: string | null = null;
  let previous: string | null = null;
  let timer: NodeJS.Timeout | null = null;

  const beat = async () => {
    if (previous && previous !== taskId) await o.redis.del(keys.run(previous));
    previous = taskId;
    const value = JSON.stringify({ runnerId: o.runnerId, taskId, at: new Date().toISOString() });
    await o.redis.set(keys.runner(o.runnerId), value, 'EX', ttl);
    if (taskId) await o.redis.set(keys.run(taskId), o.runnerId, 'EX', ttl);
  };

  return {
    async start() {
      await beat();
      timer = setInterval(
        () => void beat().catch(() => undefined),
        o.intervalMs ?? HEARTBEAT_INTERVAL_MS,
      );
      timer.unref();
    },
    setRun(id) {
      taskId = id;
    },
    async stop() {
      if (timer) clearInterval(timer);
      await o.redis.del(keys.runner(o.runnerId), ...(previous ? [keys.run(previous)] : []));
    },
  };
}
