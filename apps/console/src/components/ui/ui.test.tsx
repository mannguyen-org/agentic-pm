import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './button';
import { Badge, Chip } from './chip';
import { EmptyState, Skeleton } from './empty-state';

describe('UI dùng chung', () => {
  it('Button không href là <button type=button> bấm được', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Lưu</Button>);
    const b = screen.getByRole('button', { name: 'Lưu' });
    expect(b).toHaveAttribute('type', 'button');
    await userEvent.setup().click(b);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('Button có href là link; disabled thì aria-disabled, không có href', () => {
    const { rerender } = render(<Button href="/projects">Dự án</Button>);
    expect(screen.getByRole('link', { name: 'Dự án' })).toHaveAttribute('href', '/projects');
    rerender(
      <Button href="/projects" disabled>
        Dự án
      </Button>,
    );
    const a = screen.getByRole('link', { name: 'Dự án' });
    expect(a).toHaveAttribute('aria-disabled', 'true');
    expect(a).not.toHaveAttribute('href');
  });

  it('Chip và Badge hiện nội dung chữ (không chỉ dùng màu)', () => {
    render(
      <>
        <Chip tone="red">Bị chặn</Chip>
        <Badge>3</Badge>
      </>,
    );
    expect(screen.getByText('Bị chặn')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('EmptyState lỗi dùng role=alert, Skeleton báo đang tải', () => {
    render(
      <>
        <EmptyState kind="error" title="Lỗi tải">
          Thử lại
        </EmptyState>
        <Skeleton rows={2} />
      </>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Lỗi tải');
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });
});
