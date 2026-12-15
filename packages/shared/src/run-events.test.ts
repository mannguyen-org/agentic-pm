import { describe, expect, it } from 'vitest';
import {
  createUsageMeter,
  parseStreamLine,
  RUN_EVENT_TEXT_MAX,
  runChannels,
  runEventBatchSchema,
  runFinishSchema,
  truncateText,
} from './run-events.js';

const line = (o: unknown) => JSON.stringify(o);

describe('truncateText', () => {
  it('giữ nguyên chuỗi ngắn, cắt chuỗi dài và ghi số ký tự bỏ', () => {
    expect(truncateText('abc', 5)).toBe('abc');
    const t = truncateText('x'.repeat(20), 10);
    expect(t.startsWith('x'.repeat(10))).toBe(true);
    expect(t).toContain('cắt 10 ký tự');
    expect(truncateText('y'.repeat(RUN_EVENT_TEXT_MAX + 1)).length).toBeLessThan(
      RUN_EVENT_TEXT_MAX + 50,
    );
  });
});

describe('parseStreamLine: stream-json của Claude Code → event gọn (RUN-03)', () => {
  it('dòng rỗng → không có gì; dòng không phải JSON → info', () => {
    expect(parseStreamLine('   ')).toEqual({ events: [] });
    expect(parseStreamLine('hello')).toEqual({ events: [{ kind: 'info', text: 'hello' }] });
    expect(parseStreamLine('42')).toEqual({ events: [{ kind: 'info', text: '42' }] });
  });

  it('system init → init (model, số tool); system khác bỏ qua', () => {
    expect(
      parseStreamLine(
        line({ type: 'system', subtype: 'init', model: 'm1', tools: ['Read', 'Edit'] }),
      ),
    ).toEqual({ events: [{ kind: 'init', text: 'model m1, 2 tool' }] });
    expect(parseStreamLine(line({ type: 'system', subtype: 'init' }))).toEqual({
      events: [{ kind: 'init', text: 'model ?, 0 tool' }],
    });
    expect(parseStreamLine(line({ type: 'system', subtype: 'hook' }))).toEqual({ events: [] });
    expect(parseStreamLine(line({ type: 'other' }))).toEqual({ events: [] });
  });

  it('assistant: text, tool_use (Bash hiện lệnh), bỏ thinking; usage theo message id', () => {
    const r = parseStreamLine(
      line({
        type: 'assistant',
        message: {
          id: 'msg_1',
          content: [
            { type: 'thinking', thinking: 'hmm' },
            { type: 'text', text: 'Bắt đầu' },
            { type: 'tool_use', name: 'Bash', input: { command: 'npm test' } },
            { type: 'tool_use', name: 'Read', input: { file_path: 'a.md' } },
          ],
          usage: {
            input_tokens: 10,
            output_tokens: 5,
            cache_creation_input_tokens: 3,
            cache_read_input_tokens: 100,
          },
        },
      }),
    );
    expect(r.events).toEqual([
      { kind: 'text', text: 'Bắt đầu' },
      { kind: 'tool_use', text: 'Bash: npm test' },
      { kind: 'tool_use', text: 'Read: {"file_path":"a.md"}' },
    ]);
    expect(r.usage).toEqual({
      messageId: 'msg_1',
      usage: { input: 10, output: 5, cacheCreation: 3, cacheRead: 100 },
    });
  });

  it('assistant thiếu usage/id/content vẫn không lỗi', () => {
    expect(parseStreamLine(line({ type: 'assistant', message: {} }))).toEqual({ events: [] });
    expect(
      parseStreamLine(line({ type: 'assistant', message: { usage: { input_tokens: 1 } } })),
    ).toEqual({
      events: [],
      usage: { messageId: '', usage: { input: 1, output: 0, cacheCreation: 0, cacheRead: 0 } },
    });
    expect(parseStreamLine(line({ type: 'assistant' }))).toEqual({ events: [] });
  });

  it('user tool_result: chuỗi hoặc mảng text, đánh dấu lỗi', () => {
    const r = parseStreamLine(
      line({
        type: 'user',
        message: {
          content: [
            { type: 'tool_result', content: 'ok 3 tests' },
            {
              type: 'tool_result',
              is_error: true,
              content: [{ type: 'text', text: 'boom' }, { type: 'image' }],
            },
            { type: 'tool_result' },
            { type: 'text', text: 'bỏ qua' },
          ],
        },
      }),
    );
    expect(r.events).toEqual([
      { kind: 'tool_result', text: 'ok 3 tests' },
      { kind: 'tool_result', text: '✗ boom' },
      { kind: 'tool_result', text: '' },
    ]);
    expect(parseStreamLine(line({ type: 'user', message: { content: 'x' } }))).toEqual({
      events: [],
    });
    expect(parseStreamLine(line({ type: 'user' }))).toEqual({ events: [] });
    expect(
      parseStreamLine(
        line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Glob' }] } }),
      ).events,
    ).toEqual([{ kind: 'tool_use', text: 'Glob: {}' }]);
  });

  it('result thành công: cost, số lượt', () => {
    const r = parseStreamLine(
      line({
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'Xong',
        total_cost_usd: 0.42,
        num_turns: 7,
      }),
    );
    expect(r.events).toEqual([{ kind: 'result', text: 'success: Xong' }]);
    expect(r.result).toEqual({
      ok: true,
      subtype: 'success',
      text: 'Xong',
      costUsd: 0.42,
      numTurns: 7,
      rateLimited: false,
    });
  });

  it('result lỗi (hết lượt) và result thiếu trường', () => {
    const r = parseStreamLine(line({ type: 'result', subtype: 'error_max_turns', is_error: true }));
    expect(r.events).toEqual([{ kind: 'error', text: 'error_max_turns' }]);
    expect(r.result).toMatchObject({
      ok: false,
      costUsd: null,
      numTurns: null,
      rateLimited: false,
    });
    expect(parseStreamLine(line({ type: 'result' })).result).toMatchObject({
      ok: false,
      subtype: 'unknown',
    });
  });

  it('hết hạn mức subscription → rateLimited, không tính là thành công', () => {
    const a = parseStreamLine(
      line({
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'Claude AI usage limit reached|1767225600',
      }),
    );
    expect(a.result).toMatchObject({ ok: false, rateLimited: true });
    expect(a.events[0]?.kind).toBe('error');
    const b = parseStreamLine(
      line({
        type: 'result',
        subtype: 'error_during_execution',
        is_error: true,
        result: 'API Error: 429 rate_limit_error',
      }),
    );
    expect(b.result?.rateLimited).toBe(true);
    // Agent nói về "rate limit" trong kết quả bình thường thì không phải hết hạn mức.
    const c = parseStreamLine(
      line({
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'Đã thêm rate limit cho API',
      }),
    );
    expect(c.result).toMatchObject({ ok: true, rateLimited: false });
  });

  it('cắt text dài', () => {
    const r = parseStreamLine(
      line({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'z'.repeat(20_000) }] },
      }),
    );
    expect(r.events[0]?.text.length).toBeLessThan(RUN_EVENT_TEXT_MAX + 50);
  });
});

describe('createUsageMeter', () => {
  it('mỗi message id tính một lần (lấy số mới nhất), bỏ cache read khỏi ngân sách', () => {
    const m = createUsageMeter();
    m.add('a', { input: 10, output: 1, cacheCreation: 2, cacheRead: 500 });
    m.add('a', { input: 10, output: 4, cacheCreation: 2, cacheRead: 500 });
    m.add('b', { input: 5, output: 5, cacheCreation: 0, cacheRead: 100 });
    m.add('', { input: 1, output: 1, cacheCreation: 0, cacheRead: 0 });
    m.add('', { input: 1, output: 1, cacheCreation: 0, cacheRead: 0 });
    expect(m.totals()).toEqual({ tokensIn: 19, tokensOut: 11, cacheRead: 600 });
    expect(m.billable()).toBe(30);
  });
});

describe('schema API', () => {
  it('batch event: 1–500, đúng kind, text không quá dài', () => {
    const ev = { seq: 0, at: '2026-12-15T10:00:00.000Z', kind: 'text', text: 'hi' };
    expect(runEventBatchSchema.parse({ events: [ev] }).events).toHaveLength(1);
    expect(() => runEventBatchSchema.parse({ events: [] })).toThrow();
    expect(() => runEventBatchSchema.parse({ events: [{ ...ev, kind: 'x' }] })).toThrow();
    expect(() =>
      runEventBatchSchema.parse({
        events: [{ ...ev, text: 'a'.repeat(RUN_EVENT_TEXT_MAX + 200) }],
      }),
    ).toThrow();
  });

  it('finish: exit status, token, cost', () => {
    const ok = { exitStatus: 'success', tokensIn: 1, tokensOut: 2, costUsd: 0.1 };
    expect(runFinishSchema.parse(ok)).toEqual(ok);
    expect(runFinishSchema.parse({ ...ok, costUsd: null }).costUsd).toBeNull();
    expect(() => runFinishSchema.parse({ ...ok, exitStatus: 'done' })).toThrow();
    expect(() => runFinishSchema.parse({ ...ok, tokensIn: -1 })).toThrow();
  });

  it('kênh Redis theo prefix', () => {
    const c = runChannels('apm');
    expect(c.events('r1')).toBe('apm:run-events:r1');
    expect(c.eventsPattern).toBe('apm:run-events:*');
    expect(c.cancel).toBe('apm:run-cancel');
  });
});
