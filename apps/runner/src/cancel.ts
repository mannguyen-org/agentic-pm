import { Redis } from 'ioredis';

export interface CancelWatcher {
  /** Gọi `cb` khi PM huỷ run này. Trả hàm bỏ theo dõi. */
  watch(runId: string, cb: () => void): () => void;
  close(): Promise<void>;
}

/** Lệnh huỷ từ API qua Redis pub/sub (4a): một kênh chung, lọc theo runId. */
export async function createCancelWatcher(o: {
  redisUrl: string;
  channel: string;
  log: (msg: string) => void;
}): Promise<CancelWatcher> {
  const sub = new Redis(o.redisUrl);
  /* v8 ignore next -- chỉ ghi log khi Redis lỗi; ioredis tự kết nối lại */
  sub.on('error', (e: Error) => o.log(`Redis (cancel): ${e.message}`));
  const handlers = new Map<string, () => void>();
  sub.on('message', (_channel: string, raw: string) => {
    let runId: unknown;
    try {
      runId = (JSON.parse(raw) as { runId?: unknown }).runId;
    } catch {
      return;
    }
    if (typeof runId === 'string') handlers.get(runId)?.();
  });
  await sub.subscribe(o.channel);
  return {
    watch(runId, cb) {
      handlers.set(runId, cb);
      return () => handlers.delete(runId);
    },
    async close() {
      await sub.quit();
    },
  };
}
