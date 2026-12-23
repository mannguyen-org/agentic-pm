import { describe, expect, it } from 'vitest';
import { PILOT_TARGETS, pilotMetrics, type PilotMetricsInput } from './pilot-metrics.js';

const H = 3_600_000;
const T0 = Date.parse('2027-01-23T01:00:00Z');
const at = (h: number) => new Date(T0 + h * H);

function input(over: Partial<PilotMetricsInput> = {}): PilotMetricsInput {
  return {
    now: at(100),
    tasks: [
      { id: 't1', phase: 'P0', title: 'Phân tích yêu cầu' },
      { id: 't2', phase: 'P1', title: 'Viết PRD' },
      { id: 't3', phase: 'P1', title: 'Viết story' },
    ],
    transitions: [],
    reviews: [],
    runs: [],
    ...over,
  };
}

describe('pilotMetrics (QA-02): KPI §15.1 của design', () => {
  it('dự án chưa có gì: không chia cho 0, rate và trung vị là null', () => {
    const m = pilotMetrics(input());
    expect(m.firstPass).toEqual({ decided: 0, firstTime: 0, rate: null, meetsTarget: null });
    expect(m.reviewWait).toEqual({
      decided: 0,
      medianHours: null,
      maxHours: null,
      overTarget: 0,
      pending: 0,
      oldestPendingHours: null,
      meetsTarget: null,
    });
    expect(m.cost).toEqual({ totalUsd: 0, runs: 0, failedRuns: 0, byPhase: [] });
  });

  it('first-pass: chỉ quyết định ĐẦU TIÊN của mỗi task tính; reject và yêu cầu sửa là trượt', () => {
    const m = pilotMetrics(
      input({
        reviews: [
          { taskId: 't1', decision: 'approve', at: at(1) },
          { taskId: 't1', decision: 'changes', at: at(3) },
          // t2 bị yêu cầu sửa rồi mới duyệt: không phải lần đầu.
          { taskId: 't2', decision: 'approve', at: at(9) },
          { taskId: 't2', decision: 'changes', at: at(5) },
          { taskId: 't3', decision: 'reject', at: at(6) },
        ],
      }),
    );
    expect(m.firstPass).toEqual({ decided: 3, firstTime: 1, rate: 1 / 3, meetsTarget: false });
  });

  it('first-pass đạt khi ≥ 60%', () => {
    expect(PILOT_TARGETS.firstPassRate).toBe(0.6);
    const reviews = ['t1', 't2', 't3'].map((taskId, i) => ({
      taskId,
      decision: i < 2 ? ('approve' as const) : ('changes' as const),
      at: at(i),
    }));
    expect(pilotMetrics(input({ reviews })).firstPass.meetsTarget).toBe(true);
  });

  it('thời gian chờ duyệt: mỗi lần vào awaiting_review tới lần rời đi; còn chờ tính tới now', () => {
    const m = pilotMetrics(
      input({
        now: at(40),
        transitions: [
          { taskId: 't1', from: 'queued', to: 'running', at: at(-1) },
          { taskId: 't1', from: 'running', to: 'awaiting_review', at: at(0) },
          { taskId: 't1', from: 'awaiting_review', to: 'changes_requested', at: at(2) },
          { taskId: 't1', from: 'running', to: 'awaiting_review', at: at(10) },
          { taskId: 't1', from: 'awaiting_review', to: 'approved', at: at(30) },
          { taskId: 't2', from: 'running', to: 'awaiting_review', at: at(4) },
          { taskId: 't2', from: 'awaiting_review', to: 'approved', at: at(8) },
          // t3 còn chờ từ giờ 25.
          { taskId: 't3', from: 'running', to: 'awaiting_review', at: at(25) },
        ],
      }),
    );
    // Các lần chờ đã quyết định: 2h, 20h, 4h → trung vị 4h, max 20h, 1 lần quá 12h.
    expect(m.reviewWait).toEqual({
      decided: 3,
      medianHours: 4,
      maxHours: 20,
      overTarget: 1,
      pending: 1,
      oldestPendingHours: 15,
      meetsTarget: true,
    });
  });

  it('trung vị số chẵn lấy trung bình hai giữa; trung vị ≥ 12 giờ là không đạt', () => {
    const transitions = [
      { taskId: 't1', from: 'running', to: 'awaiting_review', at: at(0) },
      { taskId: 't1', from: 'awaiting_review', to: 'approved', at: at(12) },
      { taskId: 't2', from: 'running', to: 'awaiting_review', at: at(0) },
      { taskId: 't2', from: 'awaiting_review', to: 'approved', at: at(14) },
    ];
    const w = pilotMetrics(input({ transitions })).reviewWait;
    expect(w.medianHours).toBe(13);
    expect(w.meetsTarget).toBe(false);
  });

  it('bỏ qua sự kiện rời awaiting_review không có lần vào tương ứng (dữ liệu cũ)', () => {
    const w = pilotMetrics(
      input({
        transitions: [{ taskId: 't1', from: 'awaiting_review', to: 'approved', at: at(3) }],
      }),
    ).reviewWait;
    expect(w.decided).toBe(0);
  });

  it('chi phí: tổng, số run, run lỗi, theo phase theo thứ tự P0…P7; task lạ xếp "?"', () => {
    const m = pilotMetrics(
      input({
        runs: [
          { taskId: 't2', costUsd: 1.25, status: 'success' },
          { taskId: 't1', costUsd: 0.5, status: 'failed' },
          { taskId: 't1', costUsd: 2, status: 'success' },
          { taskId: 't3', costUsd: 0.25, status: 'timeout' },
          { taskId: 'zz', costUsd: 1, status: 'success' },
        ],
      }),
    );
    expect(m.cost).toEqual({
      totalUsd: 5,
      runs: 5,
      failedRuns: 2,
      byPhase: [
        { phase: 'P0', usd: 2.5, runs: 2 },
        { phase: 'P1', usd: 1.5, runs: 2 },
        { phase: '?', usd: 1, runs: 1 },
      ],
    });
  });

  it('run đang chạy (status null) không tính là lỗi', () => {
    const m = pilotMetrics(input({ runs: [{ taskId: 't1', costUsd: 0, status: null }] }));
    expect(m.cost.failedRuns).toBe(0);
    expect(m.cost.runs).toBe(1);
  });
});
