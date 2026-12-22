import { describe, expect, it } from 'vitest';
import {
  formatPercent,
  formatUsd,
  runNowNotice,
  sumKnown,
  pendingNote,
  phaseLabel,
  projectChip,
  runsNote,
  waitedFor,
  waitingNote,
} from './format';

const row = {
  status: 'active',
  pendingTasks: 0,
  pendingGates: 0,
  openBlockingQuestions: 0,
} as const;

describe('định dạng Dashboard', () => {
  it.each([
    [0, '$0'],
    [0.05, '$0.05'],
    [4.4, '$4.4'],
    [12.4, '$12.4'],
    [12, '$12'],
    [186.4, '$186'],
    [1234.5, '$1,235'],
  ])('formatUsd(%s) = %s', (n, s) => expect(formatUsd(n)).toBe(s));

  // API cũ hơn Console (deploy lệch phiên bản): thiếu trường thì hiện "–", không sập trang.
  it.each([undefined, null, Number.NaN])('formatUsd(%s) = –', (n) =>
    expect(formatUsd(n)).toBe('–'),
  );

  it.each([
    [42, '42%'],
    [0, '0%'],
    [undefined, '–'],
    [null, '–'],
  ])('formatPercent(%s) = %s', (n, s) => expect(formatPercent(n)).toBe(s));

  it('sumKnown bỏ qua giá trị thiếu; không có giá trị nào → null', () => {
    expect(sumKnown([1.5, undefined, 2, null])).toBe(3.5);
    expect(sumKnown([undefined, null])).toBeNull();
    expect(sumKnown([])).toBe(0);
  });

  it('nhãn phase theo mẫu vòng đời', () => {
    expect(phaseLabel('P3')).toBe('P3 · Implement');
    expect(phaseLabel('PX')).toBe('PX');
  });

  it('chip trạng thái dự án: đợi khách > chờ gate > chờ duyệt > tạm dừng > đang chạy', () => {
    expect(projectChip({ ...row, openBlockingQuestions: 1, pendingGates: 1 })).toEqual({
      text: 'đợi khách',
      tone: 'gray',
    });
    expect(projectChip({ ...row, pendingGates: 1, pendingTasks: 2 })).toEqual({
      text: 'chờ gate',
      tone: 'orange',
    });
    expect(projectChip({ ...row, pendingTasks: 2 })).toEqual({ text: 'chờ duyệt', tone: 'orange' });
    expect(projectChip({ ...row, status: 'paused' })).toEqual({ text: 'tạm dừng', tone: 'gray' });
    expect(projectChip(row)).toEqual({ text: 'đang chạy', tone: 'blue' });
  });

  it('ghi chú KPI', () => {
    expect(waitingNote(0)).toBe('Không dự án nào đợi khách');
    expect(waitingNote(2)).toBe('2 dự án đang đợi khách trả lời Q&A');
    expect(pendingNote({ total: 0, tasks: 0, gates: 0 })).toBe('Không có việc chờ duyệt');
    expect(pendingNote({ total: 3, tasks: 2, gates: 1 })).toBe('1 gate · 2 task');
    expect(runsNote({ total: 0, succeeded: 0, failed: 0, running: 0, cancelled: 0 })).toBe(
      'Chưa có run nào',
    );
    expect(runsNote({ total: 8, succeeded: 3, failed: 3, running: 1, cancelled: 1 })).toBe(
      '3 failed · 3 xong · 1 đang chạy · 1 huỷ',
    );
  });

  it('thời gian chờ', () => {
    const now = new Date('2027-01-10T10:00:00Z');
    expect(waitedFor('2027-01-10T09:59:30Z', now)).toBe('vừa xong');
    expect(waitedFor('2027-01-10T09:45:00Z', now)).toBe('15 phút');
    expect(waitedFor('2027-01-10T07:00:00Z', now)).toBe('3 giờ');
    expect(waitedFor('2027-01-08T09:00:00Z', now)).toBe('2 ngày');
  });
});

describe('SCH-01 · Run now (POST /jobs/daily-run/run)', () => {
  const exec = (over: Record<string, unknown>) => ({
    status: 'success',
    result: null,
    error: null,
    ...over,
  });

  it('giao được task / không có task', () => {
    expect(runNowNotice(exec({ result: { dispatched: ['a', 'b'] } }))).toEqual({
      tone: 'success',
      text: 'Đã giao 2 task cho agent.',
    });
    expect(runNowNotice(exec({ result: { dispatched: [] } })).tone).toBe('info');
    expect(runNowNotice(exec({ result: null })).text).toBe('Không có task nào sẵn sàng để chạy.');
  });

  it('lần trước còn chạy → bỏ qua; lỗi Redis và lỗi khác báo rõ', () => {
    expect(runNowNotice(exec({ status: 'skipped' }))).toEqual({
      tone: 'info',
      text: 'daily-run đang chạy, chưa chạy thêm lần nữa.',
    });
    expect(
      runNowNotice(exec({ status: 'failed', error: 'Chưa cấu hình hàng đợi (REDIS_URL)' })),
    ).toEqual({ tone: 'error', text: 'Chưa cấu hình hàng đợi (REDIS_URL), chưa giao được task.' });
    expect(runNowNotice(exec({ status: 'failed', error: 'boom' }))).toEqual({
      tone: 'error',
      text: 'Run now lỗi: boom',
    });
  });
});
