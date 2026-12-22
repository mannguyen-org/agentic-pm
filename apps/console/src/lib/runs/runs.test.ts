import { describe, expect, it, vi } from 'vitest';
import {
  createSseParser,
  followRunLog,
  retryEvent,
  runLook,
  type LogEvent,
  type SseFrame,
} from './runs';

const enc = new TextEncoder();
/** Response SSE giả: đẩy từng chunk theo thứ tự, `hold` = giữ kết nối mở. */
function sse(chunks: string[], opts: { hold?: boolean; status?: number } = {}): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      if (!opts.hold) c.close();
    },
  });
  return new Response(stream, {
    status: opts.status ?? 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}
const ev = (seq: number, text: string) =>
  `id: ${seq}\ndata: ${JSON.stringify({ seq, at: '2027-01-05T08:00:00.000Z', kind: 'text', text })}\n\n`;

describe('createSseParser', () => {
  it('ghép frame bị cắt giữa chừng, bỏ comment, hỗ trợ CRLF và nhiều dòng data', () => {
    const frames: SseFrame[] = [];
    const feed = createSseParser((f) => frames.push(f));
    feed('id: 1\nda');
    feed('ta: {"a":1}\n\n: keep-alive\n\n');
    feed('event: end\r\ndata: {"exitStatus":"success"}\r\n\r\n');
    feed('data: dòng 1\ndata: dòng 2\n\n');
    expect(frames).toEqual([
      { id: '1', event: 'message', data: '{"a":1}' },
      { id: undefined, event: 'end', data: '{"exitStatus":"success"}' },
      { id: undefined, event: 'message', data: 'dòng 1\ndòng 2' },
    ]);
  });
});

describe('followRunLog', () => {
  it('nhận log theo thứ tự, gọi onEnd khi run đóng, không mở lại', async () => {
    const open = vi.fn<(after: number | null) => Promise<Response>>(() =>
      Promise.resolve(
        sse([
          ev(0, 'a'),
          'event: ping\ndata: {}\n\n',
          ev(1, 'b'),
          'event: end\ndata: {"exitStatus":"success"}\n\n',
        ]),
      ),
    );
    const events: LogEvent[] = [];
    const end = vi.fn();
    await followRunLog({ open, onEvent: (e) => events.push(e), onEnd: end, retryMs: 1 });
    expect(events.map((e) => e.text)).toEqual(['a', 'b']);
    expect(end).toHaveBeenCalledWith('success');
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(null);
  });

  it('rớt kết nối → nối lại từ seq cuối (Last-Event-ID), không lặp và không mất dòng', async () => {
    const responses = [
      sse([ev(0, 'a'), ev(1, 'b')]),
      sse([ev(1, 'b'), ev(2, 'c'), 'event: end\ndata: {"exitStatus":"failed"}\n\n']),
    ];
    const open = vi.fn<(after: number | null) => Promise<Response>>(() =>
      Promise.resolve(responses.shift() as Response),
    );
    const states: string[] = [];
    const events: LogEvent[] = [];
    await followRunLog({
      open,
      onEvent: (e) => events.push(e),
      onEnd: () => undefined,
      onState: (s) => states.push(s),
      retryMs: 1,
    });
    expect(events.map((e) => e.seq)).toEqual([0, 1, 2]);
    expect(open.mock.calls.map((c) => c[0])).toEqual([null, 1]);
    expect(states).toEqual(['live', 'reconnecting', 'live', 'ended']);
  });

  it('lỗi mạng khi mở → thử lại; HTTP 404/403 → dừng hẳn với lỗi', async () => {
    const open = vi
      .fn<(after: number | null) => Promise<Response>>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response('{}', { status: 404 }));
    const onError = vi.fn();
    await followRunLog({
      open,
      onEvent: () => undefined,
      onEnd: () => undefined,
      onError,
      retryMs: 1,
    });
    expect(open).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledWith(404);
  });

  it('503 (chưa bật Redis) cũng dừng, không thử lại mãi', async () => {
    const open = vi.fn(() => Promise.resolve(new Response('{}', { status: 503 })));
    const onError = vi.fn();
    await followRunLog({
      open,
      onEvent: () => undefined,
      onEnd: () => undefined,
      onError,
      retryMs: 1,
    });
    expect(open).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(503);
  });

  it('huỷ bằng AbortSignal: dừng đọc, không nối lại', async () => {
    const ctrl = new AbortController();
    const open = vi.fn(() => Promise.resolve(sse([ev(0, 'a')], { hold: true })));
    const events: LogEvent[] = [];
    const done = followRunLog({
      open,
      onEvent: (e) => {
        events.push(e);
        ctrl.abort();
      },
      onEnd: () => undefined,
      signal: ctrl.signal,
      retryMs: 1,
    });
    await done;
    expect(events).toHaveLength(1);
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe('runLook / retryEvent', () => {
  it('nhãn và màu theo trạng thái run', () => {
    expect(runLook('running', false)).toEqual({ text: 'đang chạy', tone: 'blue' });
    expect(runLook('running', true)).toEqual({ text: 'đang huỷ', tone: 'gray' });
    expect(runLook('success', false)).toEqual({ text: 'xong', tone: 'green' });
    expect(runLook('failed', false)).toEqual({ text: 'failed', tone: 'red' });
    expect(runLook('timeout', false)).toEqual({ text: 'failed · timeout', tone: 'red' });
    expect(runLook('budget_exceeded', false)).toEqual({ text: 'hết ngân sách', tone: 'red' });
    expect(runLook('cancelled', false)).toEqual({ text: 'đã huỷ', tone: 'gray' });
  });

  it('Chạy lại chỉ khi task failed (retry) hoặc blocked (unblock), và run đã đóng', () => {
    expect(retryEvent('failed', 'timeout')).toBe('retry');
    expect(retryEvent('blocked', 'cancelled')).toBe('unblock');
    expect(retryEvent('awaiting_review', 'success')).toBeNull();
    expect(retryEvent('failed', 'running')).toBeNull();
  });
});
