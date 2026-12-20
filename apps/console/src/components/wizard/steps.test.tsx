import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { emptyWizard } from '@/lib/wizard/wizard';
import { WizardResult } from './result';
import { BudgetStep, FilesStep, InfoStep, Stepper, agentRoster } from './steps';

describe('Wizard steps', () => {
  it('Stepper đánh dấu bước hiện tại', () => {
    render(<Stepper step={3} />);
    expect(screen.getByText(/3\. Stack & Coolify/).closest('li')).toHaveAttribute(
      'aria-current',
      'step',
    );
  });

  it('InfoStep: mã tự viết hoa, lỗi gắn với ô qua aria-describedby', () => {
    const onChange = vi.fn();
    render(<InfoStep info={emptyWizard().info} errors={{ code: 'Mã sai' }} onChange={onChange} />);
    const code = screen.getByLabelText('Mã dự án');
    expect(code).toHaveAttribute('aria-invalid', 'true');
    expect(code).toHaveAccessibleDescription('Mã sai');
    fireEvent.change(code, { target: { value: 'booking spa' } });
    expect(onChange).toHaveBeenCalledWith({ code: 'BOOKING-SPA' });
  });

  it('FilesStep: hiện tiến độ, lỗi và ẩn nút bỏ khi đã khoá', () => {
    const file = new File(['x'], 'a.pdf', { type: 'application/pdf' });
    const b = new File(['y'], 'b.md');
    render(
      <FilesStep
        files={[
          { id: 'a', file, contentType: 'application/pdf' },
          { id: 'b', file: b, contentType: 'text/markdown' },
        ]}
        progress={{
          a: { state: 'uploading', pct: 40 },
          b: { state: 'failed', pct: 0, error: 'mạng' },
        }}
        rejected={[]}
        locked={(id) => id === 'a'}
        onAdd={() => undefined}
        onRemove={() => undefined}
      />,
    );
    expect(screen.getByText('Đang tải… 40%')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Tiến độ tải a.pdf' })).toHaveAttribute(
      'aria-valuenow',
      '40',
    );
    expect(screen.getByText('Lỗi: mạng')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bỏ a.pdf' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Bỏ b.md' })).toBeInTheDocument();
  });

  it('BudgetStep: chọn không giới hạn thì khoá ô ngân sách', () => {
    render(
      <BudgetStep
        budget={{ unlimited: true, millionTokens: 5 }}
        errors={{}}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByLabelText('Ngân sách (triệu token)')).toBeDisabled();
    expect(screen.getByLabelText('Không giới hạn')).toBeChecked();
  });

  it('agentRoster lấy agent từ template phase, Analyst làm P0', () => {
    const roster = agentRoster();
    expect(roster.find((a) => a.role === 'analyst')?.phases).toContain('P0');
    expect(roster.length).toBeGreaterThanOrEqual(8);
  });

  it('WizardResult: repo lỗi hiện lỗi và file bị bỏ qua', () => {
    render(
      <WizardResult
        project={{
          id: 'p',
          code: 'X-1',
          repoBootstrap: { status: 'failed', warnings: [], error: 'GitHub 502' },
        }}
        start={{ projectId: 'p', phase: 'P0', queued: [], waiting: ['t'] }}
        items={[{ id: 'a', file: new File(['x'], 'a.pdf'), contentType: 'application/pdf' }]}
        files={{ a: { state: 'skipped', pct: 0 } }}
      />,
    );
    expect(screen.getByText(/Tạo repo lỗi/)).toBeInTheDocument();
    expect(screen.getByText('GitHub 502')).toBeInTheDocument();
    expect(screen.getByText('Đã bỏ qua: a.pdf')).toBeInTheDocument();
    expect(screen.getByText('1 task chờ việc phụ thuộc xong.')).toBeInTheDocument();
  });
});
