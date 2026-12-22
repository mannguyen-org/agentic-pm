import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { DashboardDto } from '@/api/generated/model';
import type { ScheduleItemDto, ScheduleItemDtoJob } from '@/api/generated/model';
import { InboxPanel, KpiRow, ProjectsPanel, SchedulePanel } from './sections';

const NOW = new Date('2027-01-10T07:00:00Z');

const DATA: DashboardDto = {
  generatedAt: NOW.toISOString(),
  date: '2027-01-10',
  timeZone: 'Asia/Ho_Chi_Minh',
  kpis: {
    activeProjects: 2,
    waitingOnCustomer: 1,
    pending: { total: 3, tasks: 2, gates: 1 },
    runsToday: { total: 8, succeeded: 3, failed: 3, running: 1, cancelled: 1 },
    cost: { today: 4.4, month: 186.4 },
  },
  projects: [
    {
      id: 'a',
      code: 'CRM-ACME',
      name: 'CRM',
      customer: 'Khách ACME',
      status: 'active',
      currentPhase: 'P3',
      progress: 45,
      pendingTasks: 1,
      pendingGates: 0,
      openBlockingQuestions: 0,
    },
  ],
  inbox: {
    tasks: [
      {
        id: 't1',
        title: 'Quản lý lead',
        projectId: 'a',
        projectCode: 'CRM-ACME',
        phase: 'P3',
        agentRole: 'developer',
        skill: 'implement',
        priority: 'high',
        attempt: 2,
        waitingSince: '2027-01-10T04:00:00Z',
      },
    ],
    gates: [{ id: 'g1', code: 'G3', projectId: 'c', projectCode: 'HRM', phase: 'P2' }],
  },
  schedule: [
    {
      time: '08:00',
      job: 'daily-run',
      label: 'daily-run',
      state: 'done',
      runs: 6,
      execution: { status: 'success', startedAt: '2027-01-10T01:00:00Z', trigger: 'cron' },
    },
    {
      time: '13:00',
      job: 'rework-run',
      label: 'rework-run',
      state: 'running',
      runs: 2,
      execution: null,
    },
    {
      time: '18:00',
      job: 'daily-report',
      label: 'Báo cáo Telegram',
      state: 'upcoming',
      runs: null,
      execution: null,
    },
  ],
};

describe('Dashboard', () => {
  it('4 KPI hiện đúng số API trả về, có link tới màn chi tiết', () => {
    render(<KpiRow kpis={DATA.kpis} />);
    const tile = (label: string) => screen.getByText(label).closest('a') as HTMLElement;
    expect(within(tile('Dự án đang chạy')).getByText('2')).toBeInTheDocument();
    expect(tile('Dự án đang chạy')).toHaveAttribute('href', '/projects');
    expect(within(tile('Đang chờ anh duyệt')).getByText('3')).toBeInTheDocument();
    expect(within(tile('Đang chờ anh duyệt')).getByText('1 gate · 2 task')).toBeInTheDocument();
    expect(within(tile('Agent runs hôm nay')).getByText('8')).toBeInTheDocument();
    expect(within(tile('Chi phí hôm nay')).getByText('$4.4')).toBeInTheDocument();
    expect(within(tile('Chi phí hôm nay')).getByText('Tháng này $186')).toBeInTheDocument();
  });

  it('bảng dự án: phase, % (progressbar), chờ duyệt, chip trạng thái', () => {
    render(<ProjectsPanel projects={DATA.projects} />);
    const table = screen.getByRole('table');
    const row = within(table).getByRole('row', { name: /CRM-ACME/ });
    expect(within(row).getByText('P3 · Implement')).toBeInTheDocument();
    expect(within(row).getByText('45%')).toBeInTheDocument();
    expect(within(row).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '45');
    expect(within(row).getByText('1 task')).toBeInTheDocument();
    expect(within(row).getByText('chờ duyệt')).toBeInTheDocument();
  });

  it('chưa có dự án: gợi ý tạo dự án', () => {
    render(<ProjectsPanel projects={[]} />);
    expect(screen.getByText(/Chưa có dự án nào đang chạy/)).toBeInTheDocument();
  });

  it('Review Inbox rút gọn: gate trước, task kèm thời gian chờ và số lần', () => {
    render(<InboxPanel inbox={DATA.inbox} total={3} now={NOW} />);
    expect(screen.getByRole('link', { name: 'Xem tất cả 3' })).toHaveAttribute('href', '/inbox');
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('G3');
    expect(items[1]).toHaveTextContent('CRM-ACME · Quản lý lead');
    expect(items[1]).toHaveTextContent('lần 2');
    expect(items[1]).toHaveTextContent('3 giờ');
  });

  it('Inbox trống', () => {
    render(<InboxPanel inbox={{ tasks: [], gates: [] }} total={0} now={NOW} />);
    expect(screen.getByText('Không có việc chờ anh duyệt.')).toBeInTheDocument();
  });

  it('Lịch hôm nay: trạng thái bằng chữ, số run của job đã chạy', () => {
    render(<SchedulePanel schedule={DATA.schedule} />);
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('daily-run · 6 run');
    expect(items[0]).toHaveTextContent('xong');
    expect(items[1]).toHaveTextContent('đang chạy');
    expect(items[2]).toHaveTextContent('Báo cáo Telegram');
    expect(items[2]).toHaveTextContent('chờ');
  });

  it('SCH-01: trạng thái lấy từ lần chạy job thật (job_execution) khi có', () => {
    const at = '2027-01-10T01:00:00Z';
    render(
      <SchedulePanel
        schedule={[
          {
            ...base('daily-run'),
            state: 'done',
            execution: { status: 'failed', startedAt: at, trigger: 'cron' },
          },
          {
            ...base('rework-run'),
            state: 'upcoming',
            execution: { status: 'running', startedAt: at, trigger: 'manual' },
          },
          {
            ...base('nightly-scan'),
            state: 'passed',
            execution: { status: 'skipped', startedAt: at, trigger: 'cron' },
          },
          {
            ...base('daily-report'),
            state: 'passed',
            execution: { status: 'success', startedAt: at, trigger: 'cron' },
          },
        ]}
      />,
    );
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('lỗi');
    expect(items[1]).toHaveTextContent('đang chạy');
    expect(items[1]).toHaveTextContent('chạy tay');
    expect(items[2]).toHaveTextContent('bỏ qua');
    expect(items[3]).toHaveTextContent('xong');
  });

  it('API cũ chưa có execution: vẫn hiện theo state cũ, không sập', () => {
    const old = { ...base('daily-run'), state: 'done' } as unknown as ScheduleItemDto;
    render(<SchedulePanel schedule={[old]} />);
    expect(screen.getByRole('listitem')).toHaveTextContent('xong');
  });
});

function base(job: ScheduleItemDtoJob) {
  return { time: '08:00', job, label: job, runs: null } as const;
}
