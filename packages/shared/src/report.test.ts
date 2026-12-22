import { describe, expect, it } from 'vitest';
import {
  buildDailyReport,
  projectHealth,
  REPORT_TEXT_MAX,
  type ReportInput,
  type ReportProjectInput,
} from './report.js';

const URL = 'https://pm.example.test';

const project = (over: Partial<ReportProjectInput> = {}): ReportProjectInput => ({
  id: 'p1',
  code: 'CRM-ACME',
  name: 'CRM cho ACME',
  status: 'active',
  phase: 'P3',
  progress: 58,
  doneToday: [],
  running: [],
  pendingTasks: [],
  pendingGate: null,
  blocked: [],
  failed: [],
  openQuestions: 0,
  tokens: { limit: null, used: 0 },
  costTodayUsd: 0,
  ...over,
});

const input = (projects: ReportProjectInput[], over: Partial<ReportInput> = {}): ReportInput => ({
  date: '2026-12-01',
  projects,
  runs: { total: 23, failed: 2 },
  costTodayUsd: 12.4,
  costMonthUsd: 186,
  budgetMonthUsd: 400,
  consoleUrl: URL,
  ...over,
});

describe('REP-01 · màu sức khoẻ dự án (4a)', () => {
  it('xanh khi không có gì đáng lo', () => {
    expect(projectHealth(project())).toBe('green');
  });

  it('đỏ: task bị chặn, task lỗi hết lượt, hoặc dùng ≥ 90% ngân sách token', () => {
    expect(projectHealth(project({ blocked: [{ id: 't', title: 'US-07' }] }))).toBe('red');
    expect(projectHealth(project({ failed: [{ id: 't', title: 'US-08' }] }))).toBe('red');
    expect(projectHealth(project({ tokens: { limit: 1000, used: 900 } }))).toBe('red');
    expect(projectHealth(project({ tokens: { limit: 1000, used: 899 } }))).toBe('green');
  });

  it('vàng: chờ gate hoặc chờ duyệt task; đỏ thắng vàng', () => {
    expect(projectHealth(project({ pendingGate: 'G4' }))).toBe('yellow');
    expect(projectHealth(project({ pendingTasks: [{ id: 't', title: 'US-03' }] }))).toBe('yellow');
    expect(
      projectHealth(project({ pendingGate: 'G4', blocked: [{ id: 't', title: 'US-07' }] })),
    ).toBe('red');
  });

  it('trắng: dự án tạm dừng, hoặc chỉ đang đợi khách trả lời', () => {
    expect(projectHealth(project({ status: 'paused', blocked: [{ id: 't', title: 'x' }] }))).toBe(
      'white',
    );
    expect(projectHealth(project({ openQuestions: 5 }))).toBe('white');
    expect(projectHealth(project({ openQuestions: 5, pendingGate: 'G1' }))).toBe('yellow');
  });
});

describe('REP-01 · JSON /reports/daily theo mẫu §13.1', () => {
  it('tổng số và từng dự án, sắp xếp đỏ → vàng → xanh → trắng rồi theo mã', () => {
    const r = buildDailyReport(
      input([
        project({ id: 'a', code: 'LANDING-KOI', phase: 'P0', progress: 3, openQuestions: 5 }),
        project({
          id: 'b',
          code: 'CRM-ACME',
          doneToday: [
            { id: 't1', title: 'US-03' },
            { id: 't2', title: 'US-04' },
          ],
          running: [{ id: 't3', title: 'US-05 Pipeline deal' }],
          pendingTasks: [
            { id: 't1', title: 'US-03' },
            { id: 't2', title: 'US-04' },
          ],
          costTodayUsd: 4.1,
        }),
        project({ id: 'c', code: 'BOOKING-SPA', phase: 'P2', progress: 35, pendingGate: 'G3' }),
        project({
          id: 'd',
          code: 'HRM-FPT',
          phase: 'P5',
          progress: 82,
          blocked: [{ id: 't9', title: 'Fix CVE' }],
        }),
        project({ id: 'e', code: 'ALPHA', progress: 10 }),
      ]),
    );
    expect(r.projects.map((p) => [p.code, p.health])).toEqual([
      ['HRM-FPT', 'red'],
      ['BOOKING-SPA', 'yellow'],
      ['CRM-ACME', 'yellow'],
      ['ALPHA', 'green'],
      ['LANDING-KOI', 'white'],
    ]);
    expect(r.totals).toEqual({
      active_projects: 5,
      pending_reviews: 3,
      runs: 23,
      failed_runs: 2,
      cost_today_usd: 12.4,
      cost_month_usd: 186,
      budget_month_usd: 400,
    });
    const crm = r.projects.find((p) => p.code === 'CRM-ACME');
    expect(crm).toMatchObject({
      phase: 'P3',
      progress: 58,
      done_today: ['US-03', 'US-04'],
      running: ['US-05 Pipeline deal'],
      pending_review: [
        { type: 'task', ref: 'US-03', url: `${URL}/inbox/t1` },
        { type: 'task', ref: 'US-04', url: `${URL}/inbox/t2` },
      ],
      blockers: [],
      cost_today_usd: 4.1,
    });
    expect(r.projects.find((p) => p.code === 'BOOKING-SPA')?.pending_review).toEqual([
      { type: 'gate', ref: 'G3', url: `${URL}/projects/c` },
    ]);
    expect(r.projects.find((p) => p.code === 'HRM-FPT')?.blockers).toEqual(['Fix CVE bị chặn']);
    expect(r.console_url).toBe(`${URL}/inbox`);
    expect(r.date).toBe('2026-12-01');
  });

  it('blocker ghi rõ lý do: chặn, lỗi hết lượt, ngân sách, đợi khách', () => {
    const r = buildDailyReport(
      input([
        project({
          blocked: [{ id: 'a', title: 'US-07' }],
          failed: [{ id: 'b', title: 'US-08' }],
          tokens: { limit: 1000, used: 950 },
          openQuestions: 2,
        }),
      ]),
    );
    expect(r.projects[0]?.blockers).toEqual([
      'US-07 bị chặn',
      'US-08 lỗi, hết lượt thử',
      'Đã dùng 95% ngân sách token',
      'Đợi khách trả lời 2 câu hỏi',
    ]);
  });

  it('dự án tạm dừng không tính là đang chạy', () => {
    const r = buildDailyReport(
      input([project({ status: 'paused' }), project({ id: 'x', code: 'B' })]),
    );
    expect(r.totals.active_projects).toBe(1);
  });
});

describe('REP-01 · tin Telegram soạn sẵn theo mẫu §12', () => {
  it('đúng định dạng từng khối', () => {
    const r = buildDailyReport(
      input([
        project({
          code: 'CRM-ACME',
          doneToday: [
            { id: 't1', title: 'US-03' },
            { id: 't2', title: 'US-04' },
          ],
          running: [{ id: 't3', title: 'US-05 Pipeline deal' }],
          pendingTasks: [
            { id: 't1', title: 'US-03' },
            { id: 't2', title: 'US-04' },
            { id: 't4', title: 'US-06' },
          ],
        }),
        project({ id: 'c', code: 'BOOKING-SPA', phase: 'P2', progress: 35, pendingGate: 'G3' }),
        project({
          id: 'd',
          code: 'HRM-FPT',
          phase: 'P5',
          progress: 82,
          blocked: [{ id: 't9', title: 'Fix CVE' }],
        }),
        project({ id: 'k', code: 'LANDING-KOI', phase: 'P0', progress: 3, openQuestions: 5 }),
      ]),
    );
    expect(r.text).toBe(
      [
        '📊 Báo cáo tiến độ · 01/12/2026',
        '',
        '🔴 HRM-FPT · P5 Bảo mật & Vận hành · 82%',
        '⛔ Fix CVE bị chặn',
        '',
        '🟡 BOOKING-SPA · P2 Thiết kế · 35%',
        '⏳ Chờ anh: Gate G3',
        '',
        '🟡 CRM-ACME · P3 Implement · 58%',
        '✅ Xong: US-03, US-04',
        '🔄 Đang chạy: US-05 Pipeline deal',
        '⏳ Chờ anh: 3 task',
        '',
        '⚪ LANDING-KOI · P0 Intake · đợi khách trả lời 5 câu hỏi',
        '',
        '💰 Hôm nay: $12.4 · Tháng: $186 / $400',
        '🤖 23 run · 2 failed',
        '',
        `📥 Review Inbox: ${URL}/inbox`,
      ].join('\n'),
    );
  });

  it('dự án tạm dừng ghi rõ; không đặt ngân sách tháng thì bỏ phần "/ $…"; không có run', () => {
    const r = buildDailyReport(
      input([project({ status: 'paused', code: 'OLD' })], {
        budgetMonthUsd: null,
        runs: { total: 0, failed: 0 },
        costTodayUsd: 0,
        costMonthUsd: 0.95,
      }),
    );
    expect(r.text).toContain('⚪ OLD · P3 Implement · tạm dừng');
    expect(r.text).toContain('💰 Hôm nay: $0 · Tháng: $0.95');
    expect(r.text).toContain('🤖 Chưa có run nào');
    expect(r.totals.budget_month_usd).toBeNull();
  });

  it('không có dự án nào', () => {
    expect(buildDailyReport(input([])).text).toContain('Không có dự án nào đang chạy.');
  });

  it('danh sách dài rút gọn; tin quá dài thì cắt bớt dự án cuối, vẫn giữ tổng kết', () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ id: `t${i}`, title: `US-${i}` }));
    const one = buildDailyReport(input([project({ doneToday: many })]));
    expect(one.text).toContain('✅ Xong: US-0, US-1, US-2 +3');

    const long = 'x'.repeat(60);
    const projects = Array.from({ length: 120 }, (_, i) =>
      project({
        id: `p${i}`,
        code: `P-${String(i).padStart(3, '0')}`,
        running: [{ id: 'r', title: long }],
      }),
    );
    const r = buildDailyReport(input(projects));
    expect(r.text.length).toBeLessThanOrEqual(REPORT_TEXT_MAX);
    expect(r.text).toMatch(/… và \d+ dự án khác/);
    expect(r.text).toContain('💰 Hôm nay:');
    expect(r.text).toContain('📥 Review Inbox:');
    expect(r.projects).toHaveLength(120);
  });
});
