/** UI-06: logic thuần của màn Agent Runs (đọc SSE, nhãn trạng thái, chạy lại). */

export interface SseFrame {
  id: string | undefined;
  event: string;
  data: string;
}

/** Bộ tách SSE (WHATWG): nhận từng mẩu text, gọi `onFrame` cho mỗi frame đủ. */
export function createSseParser(onFrame: (f: SseFrame) => void): (chunk: string) => void {
  let buf = '';
  return (chunk) => {
    buf += chunk;
    const parts = buf.split(/\r?\n\r?\n/);
    buf = parts.pop() ?? '';
    for (const part of parts) {
      let id: string | undefined;
      let event = 'message';
      const data: string[] = [];
      for (const line of part.split(/\r?\n/)) {
        if (!line || line.startsWith(':')) continue;
        const i = line.indexOf(':');
        const field = i < 0 ? line : line.slice(0, i);
        const value = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '');
        if (field === 'id') id = value;
        else if (field === 'event') event = value;
        else if (field === 'data') data.push(value);
      }
      if (data.length > 0) onFrame({ id, event, data: data.join('\n') });
    }
  };
}

export interface LogEvent {
  seq: number;
  at: string;
  kind: string;
  text: string;
}

export type StreamState = 'live' | 'reconnecting' | 'ended';

/** HTTP không nên thử lại: run không có, không có quyền, phiên hết hạn, chưa bật Redis. */
const FATAL = new Set([400, 401, 403, 404, 503]);

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      resolve();
    });
  });

/**
 * Theo log của một run (2a): mở SSE qua `open(after)`, nối lại khi rớt mạng với seq cuối đã nhận
 * nên không mất và không lặp dòng. Trả về khi run đóng, gặp lỗi không thử lại được hoặc bị huỷ.
 */
export async function followRunLog(o: {
  open: (after: number | null) => Promise<Response>;
  onEvent: (e: LogEvent) => void;
  onEnd: (exitStatus: string) => void;
  onState?: (s: StreamState) => void;
  onError?: (status: number) => void;
  signal?: AbortSignal;
  retryMs?: number;
}): Promise<void> {
  let last: number | null = null;
  let retry = o.retryMs ?? 1000;
  const maxRetry = Math.max(retry, 15_000);
  let first = true;
  while (!o.signal?.aborted) {
    if (!first) {
      o.onState?.('reconnecting');
      await sleep(retry, o.signal);
      retry = Math.min(retry * 2, maxRetry);
      if (o.signal?.aborted) return;
    }
    first = false;
    let res: Response;
    try {
      res = await o.open(last);
    } catch {
      continue;
    }
    if (!res.ok || !res.body) {
      if (FATAL.has(res.status)) {
        o.onError?.(res.status);
        return;
      }
      continue;
    }
    o.onState?.('live');
    retry = o.retryMs ?? 1000;
    let ended = false;
    const reader = res.body.getReader();
    const abort = () => void reader.cancel().catch(() => undefined);
    o.signal?.addEventListener('abort', abort);
    const decoder = new TextDecoder();
    const feed = createSseParser((f) => {
      if (ended || o.signal?.aborted) return;
      if (f.event === 'end') {
        ended = true;
        const { exitStatus } = JSON.parse(f.data) as { exitStatus: string };
        o.onState?.('ended');
        o.onEnd(exitStatus);
      } else if (f.event === 'message') {
        const e = JSON.parse(f.data) as LogEvent;
        if (last !== null && e.seq <= last) return;
        last = e.seq;
        o.onEvent(e);
      }
    });
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done || ended || o.signal?.aborted) break;
        feed(decoder.decode(value, { stream: true }));
      }
    } catch {
      // mạng rớt giữa chừng: nối lại ở vòng sau
    } finally {
      o.signal?.removeEventListener('abort', abort);
    }
    if (ended) {
      abort();
      return;
    }
  }
}

export type Tone = 'blue' | 'green' | 'red' | 'gray' | 'orange' | 'purple';

const LOOK: Record<string, { text: string; tone: Tone }> = {
  running: { text: 'đang chạy', tone: 'blue' },
  success: { text: 'xong', tone: 'green' },
  failed: { text: 'failed', tone: 'red' },
  timeout: { text: 'failed · timeout', tone: 'red' },
  budget_exceeded: { text: 'hết ngân sách', tone: 'red' },
  cancelled: { text: 'đã huỷ', tone: 'gray' },
};

export function runLook(status: string, cancelRequested: boolean): { text: string; tone: Tone } {
  if (status === 'running' && cancelRequested) return { text: 'đang huỷ', tone: 'gray' };
  return LOOK[status] ?? { text: status, tone: 'gray' };
}

/** 3a: Chạy lại = transition sẵn có của task (retry khi failed, unblock khi blocked). */
export function retryEvent(taskStatus: string, runStatus: string): 'retry' | 'unblock' | null {
  if (runStatus === 'running') return null;
  if (taskStatus === 'failed') return 'retry';
  if (taskStatus === 'blocked') return 'unblock';
  return null;
}
