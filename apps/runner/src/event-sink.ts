import {
  RUN_EVENT_BATCH_MAX,
  type RunEvent,
  type RunEventKind,
  truncateText,
} from '@agentic-pm/shared';

export interface EventSink {
  push(kind: RunEventKind, text: string): void;
  /** Thêm giá trị cần che trong log (token GitHub nhận giữa chừng). */
  addSecret(value: string): void;
  flush(): Promise<void>;
  /** Dừng hẹn giờ, gửi phần còn lại (thử lại vài lần). */
  close(): Promise<void>;
}

/**
 * Gom log của một run, gửi về API theo lô mỗi `flushMs` (1a). Đánh seq ở runner để API bỏ trùng.
 * API lỗi thì giữ lại gửi lần sau; bộ đệm đầy thì bỏ dòng cũ nhất.
 */
export function createEventSink(o: {
  post: (events: RunEvent[]) => Promise<{ cancelRequested: boolean }>;
  flushMs?: number | undefined;
  log: (msg: string) => void;
  secrets?: string[] | undefined;
  maxBuffer?: number;
  onCancel?: () => void;
}): EventSink {
  const secrets = (o.secrets ?? []).filter(Boolean);
  const max = o.maxBuffer ?? 5000;
  let buffer: RunEvent[] = [];
  let seq = 0;
  let dropped = 0;
  let closed = false;
  let cancelled = false;
  let inflight: Promise<void> = Promise.resolve();

  const redact = (s: string) => secrets.reduce((acc, v) => acc.split(v).join('***'), s);
  const add = (kind: RunEventKind, text: string, cap = true) => {
    buffer.push({
      seq: seq++,
      at: new Date().toISOString(),
      kind,
      text: truncateText(redact(text)),
    });
    if (cap && buffer.length > max) {
      dropped += buffer.length - max;
      buffer = buffer.slice(-max);
    }
  };

  const send = async () => {
    if (dropped > 0) {
      add('info', `bỏ ${dropped} dòng log do bộ đệm đầy`, false);
      dropped = 0;
    }
    while (buffer.length > 0) {
      const batch = buffer.slice(0, RUN_EVENT_BATCH_MAX);
      try {
        const r = await o.post(batch);
        buffer = buffer.slice(batch.length);
        if (r.cancelRequested && !cancelled) {
          cancelled = true;
          o.onCancel?.();
        }
      } catch (e) {
        o.log(`gửi log thất bại, thử lại sau: ${(e as Error).message}`);
        return;
      }
    }
  };
  // Mỗi lúc chỉ một request; flush sau chờ flush trước.
  const flush = () => (inflight = inflight.then(send));
  const timer = setInterval(() => void flush(), o.flushMs ?? 500);
  timer.unref();

  return {
    push(kind, text) {
      if (!closed) add(kind, text);
    },
    addSecret(value) {
      if (value) secrets.push(value);
    },
    flush,
    async close() {
      closed = true;
      clearInterval(timer);
      for (let i = 0; i < 3 && buffer.length > 0; i++) await flush();
      await flush();
    },
  };
}
