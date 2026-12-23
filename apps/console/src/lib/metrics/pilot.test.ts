import { describe, expect, it } from 'vitest';
import type { ProjectMetricsDto } from '@/api/generated/model';
import { pilotTiles } from './pilot';

const empty: ProjectMetricsDto = {
  firstPass: { decided: 0, firstTime: 0, rate: null, meetsTarget: null },
  reviewWait: {
    decided: 0,
    medianHours: null,
    maxHours: null,
    overTarget: 0,
    pending: 0,
    oldestPendingHours: null,
    meetsTarget: null,
  },
  cost: { totalUsd: 0, runs: 0, failedRuns: 0, byPhase: [] },
};

describe('pilotTiles (QA-02)', () => {
  it('chưa có dữ liệu: "–", ghi chú mục tiêu, không tô đỏ', () => {
    expect(pilotTiles(empty)).toEqual([
      {
        label: 'First-pass',
        value: '–',
        note: 'chưa có quyết định · mục tiêu ≥ 60%',
        tone: 'default',
      },
      {
        label: 'Chờ duyệt (trung vị)',
        value: '–',
        note: 'chưa có · mục tiêu < 12 giờ',
        tone: 'default',
      },
      { label: 'Chi phí', value: '$0', note: 'chưa có run', tone: 'default' },
    ]);
  });

  it('có số liệu: phần trăm làm tròn, giờ dùng dấu phẩy, chi phí theo phase; trượt mục tiêu tô đỏ', () => {
    const t = pilotTiles({
      firstPass: { decided: 3, firstTime: 1, rate: 1 / 3, meetsTarget: false },
      reviewWait: {
        decided: 2,
        medianHours: 11.5,
        maxHours: 20,
        overTarget: 1,
        pending: 1,
        oldestPendingHours: 18.2,
        meetsTarget: true,
      },
      cost: {
        totalUsd: 4.25,
        runs: 3,
        failedRuns: 1,
        byPhase: [
          { phase: 'P0', usd: 1.5, runs: 1 },
          { phase: 'P1', usd: 2.75, runs: 2 },
        ],
      },
    });
    expect(t).toEqual([
      {
        label: 'First-pass',
        value: '33%',
        note: '1/3 task duyệt ngay · mục tiêu ≥ 60%',
        tone: 'danger',
      },
      {
        label: 'Chờ duyệt (trung vị)',
        value: '11,5 giờ',
        note: 'lâu nhất 20 giờ · 1 lần quá 12 giờ · 1 đang chờ',
        tone: 'default',
      },
      {
        label: 'Chi phí',
        value: '$4.3',
        note: '3 run · 1 lỗi · P0 $1.5 · P1 $2.8',
        tone: 'default',
      },
    ]);
  });

  it('trung vị quá mục tiêu tô đỏ; first-pass đạt không tô', () => {
    const t = pilotTiles({
      ...empty,
      firstPass: { decided: 2, firstTime: 2, rate: 1, meetsTarget: true },
      reviewWait: {
        ...empty.reviewWait,
        decided: 1,
        medianHours: 30,
        maxHours: 30,
        overTarget: 1,
        meetsTarget: false,
      },
    });
    expect(t[0]).toMatchObject({ value: '100%', tone: 'default' });
    expect(t[1]).toMatchObject({
      value: '30 giờ',
      note: 'lâu nhất 30 giờ · 1 lần quá 12 giờ',
      tone: 'danger',
    });
  });
});
