/**
 * Log của một lần chạy agent (RUN-03): đọc stream-json của Claude Code thành event gọn để đẩy về API
 * và phát realtime cho Console (SSE). Hàm thuần.
 */
import { z } from 'zod';

export const RUN_EVENT_KINDS = [
  'init',
  'text',
  'tool_use',
  'tool_result',
  'result',
  'error',
  'info',
] as const;
export type RunEventKind = (typeof RUN_EVENT_KINDS)[number];

/** Mỗi event tối đa 8 KB text; log đầy đủ lưu ở RUN-04. */
export const RUN_EVENT_TEXT_MAX = 8000;
/** Số event tối đa mỗi request. */
export const RUN_EVENT_BATCH_MAX = 500;

export const runEventSchema = z
  .object({
    seq: z.number().int().min(0),
    at: z.iso.datetime(),
    kind: z.enum(RUN_EVENT_KINDS),
    text: z.string().max(RUN_EVENT_TEXT_MAX + 100),
  })
  .strict();
export type RunEvent = z.infer<typeof runEventSchema>;

export const runEventBatchSchema = z
  .object({ events: z.array(runEventSchema).min(1).max(RUN_EVENT_BATCH_MAX) })
  .strict();

export const RUN_EXIT_STATUSES = [
  'success',
  'failed',
  'timeout',
  'cancelled',
  'budget_exceeded',
] as const;
export type RunExitStatus = (typeof RUN_EXIT_STATUSES)[number];

export const runFinishSchema = z
  .object({
    exitStatus: z.enum(RUN_EXIT_STATUSES),
    tokensIn: z.number().int().min(0),
    tokensOut: z.number().int().min(0),
    costUsd: z.number().min(0).nullable(),
  })
  .strict();
export type RunFinish = z.infer<typeof runFinishSchema>;

/** Kênh Redis pub/sub: log realtime theo run, lệnh huỷ chung cho mọi runner. */
export function runChannels(prefix: string) {
  return {
    events: (runId: string) => `${prefix}:run-events:${runId}`,
    eventsPattern: `${prefix}:run-events:*`,
    cancel: `${prefix}:run-cancel`,
  };
}

export function truncateText(s: string, max = RUN_EVENT_TEXT_MAX): string {
  return s.length <= max ? s : `${s.slice(0, max)}… (cắt ${s.length - max} ký tự)`;
}

export interface TokenUsage {
  input: number;
  output: number;
  cacheCreation: number;
  cacheRead: number;
}

export interface ClaudeResult {
  ok: boolean;
  subtype: string;
  text: string;
  costUsd: number | null;
  numTurns: number | null;
  /** Hết hạn mức subscription / bị giới hạn tốc độ (2c). */
  rateLimited: boolean;
}

export interface ParsedLine {
  events: Array<{ kind: RunEventKind; text: string }>;
  usage?: { messageId: string; usage: TokenUsage };
  result?: ClaudeResult;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => (typeof v === 'number' ? v : 0);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' ? v : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function toolUseText(b: Obj): string {
  const input = isObj(b['input']) ? b['input'] : {};
  const name = str(b['name']);
  const summary = name === 'Bash' ? str(input['command']) : JSON.stringify(input);
  return `${name}: ${summary}`;
}

function toolResultText(b: Obj): string {
  const c = b['content'];
  const text =
    typeof c === 'string'
      ? c
      : arr(c)
          .filter(isObj)
          .map((p) => str(p['text']))
          .filter(Boolean)
          .join('\n');
  return b['is_error'] === true ? `✗ ${text}` : text;
}

const USAGE_LIMIT_PREFIX = 'Claude AI usage limit reached';
const RATE_LIMIT_ERROR = /usage limit|rate.?limit|\b429\b/i;

/** Một dòng stdout của `claude -p --output-format stream-json --verbose`. */
export function parseStreamLine(line: string): ParsedLine {
  const raw = line.trim();
  if (!raw) return { events: [] };
  let msg: unknown;
  try {
    msg = JSON.parse(raw);
  } catch {
    msg = null;
  }
  if (!isObj(msg)) return { events: [{ kind: 'info', text: truncateText(raw) }] };

  switch (msg['type']) {
    case 'system': {
      if (msg['subtype'] !== 'init') return { events: [] };
      const model = str(msg['model']) || '?';
      return {
        events: [{ kind: 'init', text: `model ${model}, ${arr(msg['tools']).length} tool` }],
      };
    }
    case 'assistant': {
      const m = isObj(msg['message']) ? msg['message'] : {};
      const events: ParsedLine['events'] = [];
      for (const b of arr(m['content']).filter(isObj)) {
        if (b['type'] === 'text') events.push({ kind: 'text', text: truncateText(str(b['text'])) });
        else if (b['type'] === 'tool_use') {
          events.push({ kind: 'tool_use', text: truncateText(toolUseText(b)) });
        }
      }
      const out: ParsedLine = { events };
      if (isObj(m['usage'])) {
        const u = m['usage'];
        out.usage = {
          messageId: str(m['id']),
          usage: {
            input: num(u['input_tokens']),
            output: num(u['output_tokens']),
            cacheCreation: num(u['cache_creation_input_tokens']),
            cacheRead: num(u['cache_read_input_tokens']),
          },
        };
      }
      return out;
    }
    case 'user': {
      const m = isObj(msg['message']) ? msg['message'] : {};
      return {
        events: arr(m['content'])
          .filter(isObj)
          .filter((b) => b['type'] === 'tool_result')
          .map((b) => ({ kind: 'tool_result' as const, text: truncateText(toolResultText(b)) })),
      };
    }
    case 'result': {
      const subtype = str(msg['subtype']) || 'unknown';
      const text = str(msg['result']);
      const isError = msg['is_error'] !== false;
      const rateLimited =
        text.startsWith(USAGE_LIMIT_PREFIX) || (isError && RATE_LIMIT_ERROR.test(text));
      const ok = !isError && !rateLimited;
      return {
        events: [
          {
            kind: ok ? 'result' : 'error',
            text: truncateText(text ? `${subtype}: ${text}` : subtype),
          },
        ],
        result: {
          ok,
          subtype,
          text,
          costUsd: numOrNull(msg['total_cost_usd']),
          numTurns: numOrNull(msg['num_turns']),
          rateLimited,
        },
      };
    }
    default:
      return { events: [] };
  }
}

/**
 * Cộng token theo message id (stream-json lặp lại usage của cùng message cho từng khối nội dung).
 * Ngân sách không tính cache read (rẻ và lặp lại mỗi lượt).
 */
export function createUsageMeter() {
  const byId = new Map<string, TokenUsage>();
  const anonymous: TokenUsage[] = [];
  const all = () => [...byId.values(), ...anonymous];
  return {
    add(messageId: string, usage: TokenUsage): void {
      if (messageId) byId.set(messageId, usage);
      else anonymous.push(usage);
    },
    totals(): { tokensIn: number; tokensOut: number; cacheRead: number } {
      let tokensIn = 0;
      let tokensOut = 0;
      let cacheRead = 0;
      for (const u of all()) {
        tokensIn += u.input + u.cacheCreation;
        tokensOut += u.output;
        cacheRead += u.cacheRead;
      }
      return { tokensIn, tokensOut, cacheRead };
    },
    billable(): number {
      const t = this.totals();
      return t.tokensIn + t.tokensOut;
    },
  };
}
