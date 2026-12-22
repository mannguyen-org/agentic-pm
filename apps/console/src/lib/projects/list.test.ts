import { describe, expect, it } from 'vitest';
import type { ProjectListItemDto } from '@/api/generated/model';
import { FILTERS, countByFilter, filterProjects, projectLook, projectNote } from './list';

const p = (over: Partial<ProjectListItemDto> = {}): ProjectListItemDto => ({
  id: 'x',
  code: 'CRM-ACME',
  name: 'Hệ thống CRM',
  status: 'active',
  currentPhase: 'P3',
  customer: { id: 'c', name: 'ACME' },
  openBlockingQuestions: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
  progress: 40,
  pendingGates: 0,
  pendingReviews: 0,
  costUsd: 12,
  ...over,
});

const RUNNING = p({ id: 'a' });
const GATE = p({ id: 'g', code: 'BOOKING-SPA', pendingGates: 1, customer: null });
const REVIEW = p({ id: 'r', code: 'HRM', pendingReviews: 2 });
const QNA = p({ id: 'q', code: 'LANDING-KOI', name: 'Landing Koi', openBlockingQuestions: 3 });
const PAUSED = p({ id: 'z', code: 'OLD', status: 'paused' });
const DONE = p({ id: 'd', code: 'SHOP', status: 'done', pendingReviews: 1 });
const ALL = [RUNNING, GATE, REVIEW, QNA, PAUSED, DONE];

describe('lọc danh sách dự án', () => {
  it('đếm theo từng bộ lọc; "chờ anh" chỉ tính dự án chưa xong có gate/task chờ duyệt', () => {
    expect(countByFilter(ALL)).toEqual({ active: 4, waiting: 2, paused: 1, done: 1, all: 6 });
    expect(FILTERS.map((f) => f.key)).toEqual(['active', 'waiting', 'paused', 'done', 'all']);
  });

  it('lọc theo trạng thái và tìm theo mã, tên, khách (không phân biệt hoa thường, dấu)', () => {
    expect(filterProjects(ALL, 'waiting', '').map((x) => x.id)).toEqual(['g', 'r']);
    expect(filterProjects(ALL, 'all', 'koi').map((x) => x.id)).toEqual(['q']);
    expect(filterProjects(ALL, 'all', 'acme').map((x) => x.id)).toEqual(['a', 'r', 'q', 'z', 'd']);
    expect(filterProjects(ALL, 'all', 'he thong').length).toBe(5);
    expect(filterProjects(ALL, 'done', '').map((x) => x.id)).toEqual(['d']);
  });
});

describe('nhãn và ghi chú của thẻ dự án', () => {
  it('ưu tiên: xong > tạm dừng > chờ gate > chờ duyệt > đợi khách > đang chạy', () => {
    expect(projectLook(DONE)).toEqual({ label: 'đã xong', tone: 'green' });
    expect(projectLook(PAUSED)).toEqual({ label: 'tạm dừng', tone: 'gray' });
    expect(projectLook(GATE)).toEqual({ label: 'chờ gate', tone: 'orange' });
    expect(projectLook(REVIEW)).toEqual({ label: 'chờ duyệt', tone: 'orange' });
    expect(projectLook(QNA)).toEqual({ label: 'đợi khách', tone: 'gray' });
    expect(projectLook(RUNNING)).toEqual({ label: 'đang chạy', tone: 'blue' });
  });

  it('ghi chú nêu việc PM cần làm, không có thì để trống', () => {
    expect(projectNote(GATE)).toBe('G4 chờ anh duyệt');
    expect(projectNote(p({ currentPhase: 'P1', pendingGates: 1, pendingReviews: 2 }))).toBe(
      'G2 chờ anh duyệt · 2 task chờ duyệt',
    );
    expect(projectNote(QNA)).toBe('3 câu hỏi blocking chờ khách');
    expect(projectNote(RUNNING)).toBe('');
    expect(projectNote(DONE)).toBe('');
  });
});
