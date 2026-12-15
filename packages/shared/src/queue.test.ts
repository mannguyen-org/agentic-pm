import { describe, expect, it } from 'vitest';
import {
  agentJobSchema,
  compareCandidates,
  DEFAULT_QUEUE_LIMITS,
  type DispatchCandidate,
  RETRY_BACKOFF_MS,
  runTimeoutMin,
  selectForDispatch,
} from './queue.js';

const T0 = new Date('2026-12-26T08:00:00Z');
const day = (n: number) => new Date(T0.getTime() + n * 86_400_000);
let seq = 0;
const c = (over: Partial<DispatchCandidate> = {}): DispatchCandidate => ({
  taskId: `t${String(++seq).padStart(3, '0')}`,
  projectId: 'A',
  rework: false,
  dueDate: null,
  priority: 'medium',
  queuedAt: T0,
  ...over,
});
const ids = (xs: DispatchCandidate[]) => xs.map((x) => x.taskId);

describe('hằng số queue (design 5.1)', () => {
  it('toàn hệ thống 4, mỗi dự án 2; backoff retry 10 phút; timeout 45 / P3 90 phút', () => {
    expect(DEFAULT_QUEUE_LIMITS).toEqual({ global: 4, perProject: 2 });
    expect(RETRY_BACKOFF_MS).toBe(10 * 60 * 1000);
    expect(runTimeoutMin('P0')).toBe(45);
    expect(runTimeoutMin('P3')).toBe(90);
  });
});

describe('compareCandidates: rework > deadline > priority', () => {
  it('rework đứng trước mọi task khác, kể cả task critical sắp hết hạn', () => {
    const rework = c({ rework: true, priority: 'low' });
    const urgent = c({ dueDate: day(0), priority: 'critical' });
    expect([urgent, rework].sort(compareCandidates)).toEqual([rework, urgent]);
  });

  it('cùng nhóm: deadline sớm hơn trước; không có deadline xếp sau', () => {
    const later = c({ dueDate: day(5) });
    const sooner = c({ dueDate: day(1) });
    const none = c({ priority: 'critical' });
    expect([none, later, sooner].sort(compareCandidates)).toEqual([sooner, later, none]);
  });

  it('cùng deadline: critical > high > medium > low, rồi chờ lâu hơn trước, rồi theo id', () => {
    const low = c({ priority: 'low' });
    const high = c({ priority: 'high' });
    const crit = c({ priority: 'critical' });
    const medOld = c({ queuedAt: day(-1) });
    const medNew = c({ queuedAt: day(0) });
    const medNewB = c({ queuedAt: day(0) });
    expect([low, medNewB, medNew, high, medOld, crit].sort(compareCandidates)).toEqual([
      crit,
      high,
      medOld,
      medNew,
      medNewB,
      low,
    ]);
  });
  it('so sánh đối xứng theo từng tiêu chí; trùng hết thì bằng nhau', () => {
    const pairs: Array<[DispatchCandidate, DispatchCandidate]> = [
      [c({ rework: true }), c()],
      [c({ dueDate: day(1) }), c({ dueDate: day(2) })],
      [c({ priority: 'high' }), c({ priority: 'low' })],
      [c({ queuedAt: day(-1) }), c()],
      [c({ taskId: 'a' }), c({ taskId: 'b' })],
    ];
    for (const [first, second] of pairs) {
      expect(compareCandidates(first, second)).toBeLessThan(0);
      expect(compareCandidates(second, first)).toBeGreaterThan(0);
    }
    const x = c();
    expect(compareCandidates(x, { ...x })).toBe(0);
  });
});

describe('selectForDispatch: chỉ lấy khi còn chỗ', () => {
  it('hàng đợi rỗng hoặc hết chỗ toàn hệ thống → không lấy gì', () => {
    expect(selectForDispatch([], new Map())).toEqual([]);
    expect(
      selectForDispatch(
        [c(), c({ projectId: 'B' })],
        new Map([
          ['A', 2],
          ['B', 2],
        ]),
      ),
    ).toEqual([]);
  });

  it('mỗi dự án tối đa 2, toàn hệ thống tối đa 4, theo thứ tự ưu tiên', () => {
    const a = [c({ priority: 'low' }), c({ priority: 'critical' }), c({ priority: 'high' })];
    const b = [c({ projectId: 'B' }), c({ projectId: 'B', rework: true })];
    const d = [c({ projectId: 'D', dueDate: day(1) })];
    const picked = selectForDispatch([...a, ...b, ...d], new Map());
    // rework B → deadline D → critical A → high A; A đã đủ 2, B còn 1 chỗ nhưng toàn hệ thống đủ 4
    expect(ids(picked)).toEqual([b[1], d[0], a[1], a[2]].map((x) => x?.taskId));
  });

  it('tính cả chỗ đang bận: dự án đã chạy 1 chỉ lấy thêm 1', () => {
    const a = [c(), c(), c()];
    const b = [c({ projectId: 'B' })];
    const picked = selectForDispatch([...a, ...b], new Map([['A', 1]]));
    expect(ids(picked)).toEqual([a[0]?.taskId, b[0]?.taskId]);
  });

  it('giới hạn cấu hình được (Settings) và phải ≥ 1', () => {
    const xs = [c(), c({ projectId: 'B' }), c({ projectId: 'C' })];
    expect(selectForDispatch(xs, new Map(), { global: 1, perProject: 1 })).toHaveLength(1);
    expect(() => selectForDispatch(xs, new Map(), { global: 0, perProject: 1 })).toThrow();
    expect(() => selectForDispatch(xs, new Map(), { global: 4, perProject: 0 })).toThrow();
  });

  it('không đổi mảng đầu vào', () => {
    const xs = [c({ priority: 'low' }), c({ priority: 'critical' })];
    const before = ids(xs);
    selectForDispatch(xs, new Map());
    expect(ids(xs)).toEqual(before);
  });
});

describe('agentJobSchema', () => {
  const job = {
    taskId: '01900000-0000-7000-8000-000000000001',
    projectId: '01900000-0000-7000-8000-000000000002',
    attempt: 1,
    agentRole: 'analyst',
    skill: 'req-clarify',
    model: 'sonnet',
    budget: { maxTokens: 200_000, projectRemaining: null },
    timeoutMin: 45,
    rework: false,
    feedback: '',
  };

  it('nhận job hợp lệ', () => {
    expect(agentJobSchema.parse(job)).toEqual(job);
    expect(
      agentJobSchema.parse({
        ...job,
        rework: true,
        feedback: '# Feedback',
        budget: { maxTokens: 1, projectRemaining: 0 },
      }),
    ).toMatchObject({ rework: true });
  });

  it('từ chối thiếu trường, trường lạ, giá trị sai', () => {
    const noSkill: Partial<typeof job> = { ...job };
    delete noSkill.skill;
    for (const bad of [
      noSkill,
      { ...job, extra: 1 },
      { ...job, attempt: 0 },
      { ...job, agentRole: 'hacker' },
      { ...job, taskId: 'x' },
      { ...job, budget: { maxTokens: 0, projectRemaining: null } },
      { ...job, timeoutMin: 0 },
    ]) {
      expect(agentJobSchema.safeParse(bad).success).toBe(false);
    }
  });
});
