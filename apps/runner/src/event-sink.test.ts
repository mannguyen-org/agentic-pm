import type { RunEvent } from '@agentic-pm/shared';
import { describe, expect, it } from 'vitest';
import { createEventSink } from './event-sink.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function fakePost(opts: { failTimes?: number; cancel?: boolean } = {}) {
  const batches: RunEvent[][] = [];
  let fails = opts.failTimes ?? 0;
  const post = (events: RunEvent[]) => {
    if (fails > 0) {
      fails--;
      return Promise.reject(new Error('API tạm lỗi'));
    }
    batches.push(events);
    return Promise.resolve({ cancelRequested: opts.cancel ?? false });
  };
  return { post, batches };
}

describe('event sink: gom log theo lô, đánh số, che secret', () => {
  it('đánh seq tăng dần, gửi theo lô mỗi flushMs, close() gửi phần còn lại', async () => {
    const f = fakePost();
    const sink = createEventSink({ post: f.post, flushMs: 30, log: () => undefined });
    sink.push('init', 'a');
    sink.push('text', 'b');
    await sleep(80);
    sink.push('text', 'c');
    await sink.close();
    const all = f.batches.flat();
    expect(all.map((e) => [e.seq, e.kind, e.text])).toEqual([
      [0, 'init', 'a'],
      [1, 'text', 'b'],
      [2, 'text', 'c'],
    ]);
    expect(f.batches.length).toBe(2);
    expect(Date.parse(all[0]?.at ?? '')).not.toBeNaN();
    sink.push('text', 'sau khi đóng'); // bỏ qua
    await sink.flush();
    expect(f.batches.flat()).toHaveLength(3);
  });

  it('che secret (token GitHub, khoá Claude), cắt text dài', async () => {
    const f = fakePost();
    const sink = createEventSink({
      post: f.post,
      flushMs: 10_000,
      log: () => undefined,
      secrets: ['sk-ant-123'],
    });
    sink.addSecret('ghs_abc');
    sink.addSecret('');
    sink.push('tool_result', 'remote https://x-access-token:ghs_abc@github.com key=sk-ant-123');
    sink.push('text', 'z'.repeat(50_000));
    await sink.close();
    const [a, b] = f.batches.flat();
    expect(a?.text).toBe('remote https://x-access-token:***@github.com key=***');
    expect(b?.text.length).toBeLessThan(8100);
  });

  it('API lỗi → giữ log, gửi lại lần sau; không gửi trùng', async () => {
    const logs: string[] = [];
    const f = fakePost({ failTimes: 1 });
    const sink = createEventSink({ post: f.post, flushMs: 10_000, log: (m) => logs.push(m) });
    sink.push('text', 'a');
    await sink.flush();
    expect(f.batches).toHaveLength(0);
    expect(logs.join()).toMatch(/API tạm lỗi/);
    sink.push('text', 'b');
    await sink.flush();
    expect(f.batches.flat().map((e) => e.text)).toEqual(['a', 'b']);
  });

  it('bộ đệm đầy (API chết lâu) → bỏ dòng cũ nhất, báo số dòng bỏ', async () => {
    const f = fakePost({ failTimes: 100 });
    const sink = createEventSink({
      post: f.post,
      flushMs: 10_000,
      log: () => undefined,
      maxBuffer: 3,
    });
    for (let i = 0; i < 5; i++) sink.push('text', `l${i}`);
    await sink.close(); // thử lại vài lần rồi bỏ
    const g = fakePost();
    const sink2 = createEventSink({
      post: g.post,
      flushMs: 10_000,
      log: () => undefined,
      maxBuffer: 3,
    });
    for (let i = 0; i < 5; i++) sink2.push('text', `l${i}`);
    await sink2.close();
    const texts = g.batches.flat().map((e) => e.text);
    expect(texts).toEqual(['l2', 'l3', 'l4', 'bỏ 2 dòng log do bộ đệm đầy']);
  });

  it('lô lớn chia thành nhiều request ≤ 500 event', async () => {
    const f = fakePost();
    const sink = createEventSink({ post: f.post, flushMs: 10_000, log: () => undefined });
    for (let i = 0; i < 1200; i++) sink.push('text', String(i));
    await sink.close();
    expect(f.batches.map((b) => b.length)).toEqual([500, 500, 200]);
  });

  it('API báo cancelRequested → gọi onCancel một lần', async () => {
    let n = 0;
    const f = fakePost({ cancel: true });
    const sink = createEventSink({
      post: f.post,
      flushMs: 10_000,
      log: () => undefined,
      onCancel: () => n++,
    });
    sink.push('text', 'a');
    await sink.flush();
    sink.push('text', 'b');
    await sink.close();
    expect(n).toBe(1);
  });

  it('flush khi đang gửi thì chờ lượt trước (không gửi song song)', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const post = async (events: RunEvent[]) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await sleep(30);
      inFlight--;
      return { cancelRequested: events.length < 0 };
    };
    const sink = createEventSink({ post, flushMs: 5, log: () => undefined });
    for (let i = 0; i < 5; i++) {
      sink.push('text', String(i));
      await sleep(10);
    }
    await sink.close();
    expect(maxInFlight).toBe(1);
  });

  it('API báo huỷ mà không có onCancel → bỏ qua', async () => {
    const f = fakePost({ cancel: true });
    const sink = createEventSink({ post: f.post, flushMs: 10_000, log: () => undefined });
    sink.push('text', 'a');
    await expect(sink.close()).resolves.toBeUndefined();
  });
});
