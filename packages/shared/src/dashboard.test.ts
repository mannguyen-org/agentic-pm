import { describe, expect, it } from 'vitest';
import {
  DAILY_SCHEDULE,
  buildSchedule,
  localDay,
  projectProgress,
  scheduleWindows,
  type PhaseProgress,
} from './dashboard.js';
import { PHASE_CODES } from './lifecycle.js';

/** 8 phase, `approved` phase đầu đã duyệt, phase kế đang `current`. */
function phases(approved: number, current: PhaseProgress['status'] = 'active'): PhaseProgress[] {
  return PHASE_CODES.map((code, i) => ({
    code,
    status: i < approved ? 'approved' : i === approved ? current : 'pending',
  }));
}

describe('projectProgress', () => {
  it('dự án mới (P0 active, chưa task xong) = 0%', () => {
    expect(
      projectProgress({ projectStatus: 'active', phases: phases(0), currentPhaseTasks: [] }),
    ).toBe(0);
  });

  it('(phase đã duyệt + tỉ lệ task approved của phase hiện tại) / 8, làm tròn xuống', () => {
    // 3 phase duyệt + 1/2 task approved → 3.5/8 = 43.75%
    expect(
      projectProgress({
        projectStatus: 'active',
        phases: phases(3),
        currentPhaseTasks: ['approved', 'running'],
      }),
    ).toBe(43);
  });

  it('task rejected không tính vào mẫu số', () => {
    expect(
      projectProgress({
        projectStatus: 'active',
        phases: phases(0),
        currentPhaseTasks: ['approved', 'rejected'],
      }),
    ).toBe(12); // 1/8
  });

  it('phase chờ gate (mọi task approved) tính trọn phase hiện tại', () => {
    expect(
      projectProgress({
        projectStatus: 'active',
        phases: phases(2, 'awaiting_gate'),
        currentPhaseTasks: ['approved', 'approved'],
      }),
    ).toBe(37); // 3/8
  });

  it('dự án done = 100%, không vượt 100%', () => {
    expect(
      projectProgress({ projectStatus: 'done', phases: phases(5), currentPhaseTasks: [] }),
    ).toBe(100);
    expect(
      projectProgress({
        projectStatus: 'active',
        phases: phases(8),
        currentPhaseTasks: ['approved'],
      }),
    ).toBe(100);
  });

  it('dự án tạm dừng vẫn hiện tiến độ đã đạt', () => {
    expect(
      projectProgress({ projectStatus: 'paused', phases: phases(4), currentPhaseTasks: [] }),
    ).toBe(50);
  });
});

describe('localDay (giờ Việt Nam, UTC+7)', () => {
  it('ngày bắt đầu 00:00 giờ VN dù giờ UTC còn ở hôm trước', () => {
    // 20/12 23:30 UTC = 21/12 06:30 giờ VN
    const d = localDay(new Date('2026-12-20T23:30:00Z'));
    expect(d.dayStart.toISOString()).toBe('2026-12-20T17:00:00.000Z');
    expect(d.dayEnd.toISOString()).toBe('2026-12-21T17:00:00.000Z');
    expect(d.monthStart.toISOString()).toBe('2026-11-30T17:00:00.000Z');
    expect(d.at('08:00').toISOString()).toBe('2026-12-21T01:00:00.000Z');
    expect(d.date).toBe('2026-12-21');
  });

  it('đầu tháng 1: monthStart là 01/01 giờ VN', () => {
    const d = localDay(new Date('2027-01-01T00:00:00Z')); // 07:00 VN ngày 01/01
    expect(d.monthStart.toISOString()).toBe('2026-12-31T17:00:00.000Z');
  });
});

describe('lịch hôm nay', () => {
  const at = (vn: string) => new Date(`2026-12-21T${vn}:00+07:00`);

  it('đúng thứ tự design mục 11 (không gồm watchdog)', () => {
    expect(DAILY_SCHEDULE.map((s) => s.job)).toEqual([
      'daily-run',
      'rework-run',
      'daily-report',
      'nightly-scan',
    ]);
  });

  it('khung giờ đếm run: daily-run 08:00–13:00, rework-run 13:00–hết ngày', () => {
    const w = scheduleWindows(localDay(at('10:00')));
    expect(w['daily-run'].from.toISOString()).toBe('2026-12-21T01:00:00.000Z');
    expect(w['daily-run'].to.toISOString()).toBe('2026-12-21T06:00:00.000Z');
    expect(w['rework-run'].from.toISOString()).toBe('2026-12-21T06:00:00.000Z');
    expect(w['rework-run'].to.toISOString()).toBe('2026-12-21T17:00:00.000Z');
  });

  it('trước 08:00 mọi job đều sắp tới', () => {
    const s = buildSchedule(at('07:59'), {});
    expect(s.map((i) => i.state)).toEqual(['upcoming', 'upcoming', 'upcoming', 'upcoming']);
    expect(s[0]?.runs).toBeNull();
  });

  it('job có số liệu run: còn run chạy → running, hết → done kèm số run', () => {
    const s = buildSchedule(at('14:00'), {
      'daily-run': { total: 18, running: 0 },
      'rework-run': { total: 3, running: 2 },
    });
    expect(s[0]).toMatchObject({ job: 'daily-run', state: 'done', runs: 18 });
    expect(s[1]).toMatchObject({ job: 'rework-run', state: 'running', runs: 3 });
    expect(s[2]).toMatchObject({ job: 'daily-report', state: 'upcoming', runs: null });
  });

  it('job không có số liệu đã qua giờ → passed; 02:00 là đêm nay nên luôn sắp tới', () => {
    const s = buildSchedule(at('19:00'), {});
    expect(s[2]).toMatchObject({ job: 'daily-report', state: 'passed' });
    expect(s[3]).toMatchObject({ job: 'nightly-scan', state: 'upcoming', nextDay: true });
    expect(s[0]).toMatchObject({ job: 'daily-run', state: 'done', runs: 0 });
  });
});
