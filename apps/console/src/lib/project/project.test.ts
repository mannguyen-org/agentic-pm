import { describe, expect, it } from 'vitest';
import {
  BOARD_COLUMNS,
  artifactTree,
  boardColumns,
  gateView,
  reworkBlockers,
  reworkCandidates,
  stepperItems,
  type BoardTask,
  type PhaseLike,
} from './project';

const task = (over: Partial<BoardTask>): BoardTask => ({
  id: over.id ?? 't',
  title: 'Việc',
  phase: 'P0',
  status: 'draft',
  agentRole: 'analyst',
  priority: 'medium',
  attempt: 0,
  lastFailure: null,
  ...over,
});

describe('boardColumns (2a)', () => {
  it('5 cột theo mock, gộp trạng thái, lọc theo phase', () => {
    expect(BOARD_COLUMNS.map((c) => c.title)).toEqual([
      'Chờ',
      'Đang chạy',
      'Chờ duyệt',
      'Cần sửa',
      'Done',
    ]);
    const cols = boardColumns(
      [
        task({ id: 'a', status: 'draft' }),
        task({ id: 'b', status: 'queued' }),
        task({ id: 'c', status: 'running' }),
        task({ id: 'd', status: 'awaiting_review' }),
        task({ id: 'e', status: 'changes_requested' }),
        task({ id: 'f', status: 'failed', lastFailure: 'timeout' }),
        task({ id: 'g', status: 'blocked' }),
        task({ id: 'h', status: 'approved' }),
        task({ id: 'i', status: 'rejected' }),
        task({ id: 'z', status: 'approved', phase: 'P1' }),
      ],
      'P0',
    );
    expect(cols.map((c) => c.tasks.map((t) => t.id))).toEqual([
      ['a', 'b'],
      ['c'],
      ['d'],
      ['e', 'f', 'g'],
      ['h', 'i'],
    ]);
  });

  it('chip lý do cho task lỗi/bị chặn/từ chối/chưa xếp hàng', () => {
    const cols = boardColumns(
      [
        task({ id: 'a', status: 'draft' }),
        task({ id: 'f', status: 'failed', lastFailure: 'budget_exceeded' }),
        task({ id: 'g', status: 'blocked' }),
        task({ id: 'i', status: 'rejected' }),
        task({ id: 'e', status: 'changes_requested' }),
      ],
      null,
    );
    const chip = (id: string) =>
      cols.flatMap((c) => c.tasks).find((t) => t.id === id)?.chip ?? null;
    expect(chip('a')).toEqual({ text: 'draft', tone: 'gray' });
    expect(chip('f')).toEqual({ text: 'hết ngân sách', tone: 'red' });
    expect(chip('g')).toEqual({ text: 'bị chặn', tone: 'orange' });
    expect(chip('i')).toEqual({ text: 'từ chối', tone: 'red' });
    expect(chip('e')).toBeNull();
  });

  it('trong cột: ưu tiên cao lên đầu', () => {
    const [first] = boardColumns(
      [
        task({ id: 'n', status: 'queued', priority: 'medium' }),
        task({ id: 'u', status: 'queued', priority: 'critical' }),
        task({ id: 'h', status: 'queued', priority: 'high' }),
      ],
      null,
    );
    expect(first?.tasks.map((t) => t.id)).toEqual(['u', 'h', 'n']);
  });
});

const phase = (code: string, status: PhaseLike['status'], gate: PhaseLike['gate'] = null) => ({
  id: code,
  code,
  status,
  gate,
});

describe('stepperItems', () => {
  it('đánh dấu phase xong/hiện tại/chưa tới và gate kèm theo', () => {
    const items = stepperItems(
      [
        phase('P0', 'approved', {
          id: 'g1',
          code: 'G1',
          name: 'Yêu cầu',
          status: 'approved',
          checklist: [],
        }),
        phase('P1', 'awaiting_gate', {
          id: 'g2',
          code: 'G2',
          name: 'Khởi động',
          status: 'open',
          checklist: [],
        }),
        phase('P2', 'pending'),
      ],
      'P1',
    );
    expect(items.map((i) => [i.code, i.state, i.gate?.state ?? null])).toEqual([
      ['P0', 'done', 'approved'],
      ['P1', 'current', 'waiting'],
      ['P2', 'todo', null],
    ]);
    expect(items[0]?.label).toBe('Intake');
  });
});

describe('gateView (4a)', () => {
  const gate = {
    id: 'g',
    code: 'G2',
    name: 'Khởi động',
    status: 'open' as const,
    checklist: [
      { key: 'docs', item: 'Đủ tài liệu', checked: true, auto: true },
      { key: 'pm', item: 'PM đọc PRD', checked: false, auto: false },
    ],
  };

  it('chỉ approve được khi gate mở, phase chờ gate, dự án chạy, checklist đủ', () => {
    const v = gateView(gate, 'awaiting_gate', 'active');
    expect(v.ready).toBe(false);
    expect(v.reasons).toEqual(['Chưa tick: PM đọc PRD']);
    const ok = gateView(
      { ...gate, checklist: gate.checklist.map((i) => ({ ...i, checked: true })) },
      'awaiting_gate',
      'active',
    );
    expect(ok).toEqual({ ready: true, reasons: [] });
  });

  it('báo rõ khi phase còn việc, dự án tạm dừng, gate đã quyết', () => {
    expect(gateView(gate, 'active', 'paused').reasons).toEqual([
      'Dự án đang tạm dừng',
      'Phase còn task chưa xong',
      'Chưa tick: PM đọc PRD',
    ]);
    expect(gateView({ ...gate, status: 'approved' }, 'approved', 'active').reasons).toEqual([
      'Gate đã được quyết định',
    ]);
  });
});

describe('artifactTree (3a)', () => {
  it('nhóm theo thư mục, giữ thứ tự, file gốc vào nhóm "/"', () => {
    const a = (path: string) => ({ path });
    expect(
      artifactTree([
        a('README.md'),
        a('docs/00-intake/analysis.md'),
        a('docs/00-intake/questions.md'),
        a('docs/02-design/erd.mmd'),
      ]).map((g) => [g.dir, g.items.map((i) => i.name)]),
    ).toEqual([
      ['/', ['README.md']],
      ['docs/00-intake', ['analysis.md', 'questions.md']],
      ['docs/02-design', ['erd.mmd']],
    ]);
  });
});

describe('rework ở gate (sửa UI-04: yêu cầu làm lại task đã duyệt)', () => {
  const tasks = [
    { id: 'a', phase: 'P1', status: 'approved', title: 'Viết PRD' },
    { id: 'b', phase: 'P1', status: 'running', title: 'Đang chạy' },
    { id: 'c', phase: 'P0', status: 'approved', title: 'Phase khác' },
    { id: 'd', phase: 'P1', status: 'rejected', title: 'Bị loại' },
  ];

  it('chỉ task approved hoặc rejected của đúng phase được chọn làm lại', () => {
    expect(reworkCandidates(tasks, 'P1').map((t) => t.id)).toEqual(['a', 'd']);
  });

  it('cần gate đang mở, ít nhất 1 task và có nhận xét', () => {
    expect(reworkBlockers({ gateStatus: 'open', selected: 0, feedback: ' ' })).toEqual([
      'Chọn ít nhất 1 task cần làm lại',
      'Nhập nhận xét để agent biết cần sửa gì',
    ]);
    expect(reworkBlockers({ gateStatus: 'approved', selected: 1, feedback: 'x' })).toEqual([
      'Gate đã được quyết định',
    ]);
    expect(reworkBlockers({ gateStatus: 'open', selected: 2, feedback: 'Thiếu PRD' })).toEqual([]);
  });
});
