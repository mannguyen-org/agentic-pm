import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LOGIN_ERRORS, LoginForm } from './login-form';

async function fillStep1(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Email'), ' pm@example.test ');
  await user.type(screen.getByLabelText('Mật khẩu'), 'secret-pass');
  await user.click(screen.getByRole('button', { name: 'Tiếp tục' }));
}

describe('LoginForm', () => {
  it('2 bước nhưng chỉ gửi một lần với đủ email, mật khẩu, mã', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue({ ok: true });
    const onSuccess = vi.fn();
    render(<LoginForm onSubmit={onSubmit} onSuccess={onSuccess} />);

    await fillStep1(user);
    expect(onSubmit).not.toHaveBeenCalled();
    const code = screen.getByLabelText(/Mã 6 số/);
    expect(code).toHaveAttribute('autocomplete', 'one-time-code');
    expect(screen.getByRole('button', { name: 'Đăng nhập' })).toBeDisabled();

    await user.type(code, '12a3456');
    await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({
      email: 'pm@example.test',
      password: 'secret-pass',
      totp: '123456',
    });
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('sai thông tin: báo lỗi, quay lại bước 1, không chuyển trang', async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    render(
      <LoginForm
        onSubmit={vi.fn().mockResolvedValue({ ok: false, reason: 'invalid' })}
        onSuccess={onSuccess}
      />,
    );
    await fillStep1(user);
    await user.type(screen.getByLabelText(/Mã 6 số/), '000000');
    await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));

    expect(screen.getByRole('alert')).toHaveTextContent(LOGIN_ERRORS.invalid);
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it.each(['throttled', 'network', 'server'] as const)(
    'lỗi %s: giữ ở bước 2, xoá mã',
    async (reason) => {
      const user = userEvent.setup();
      render(
        <LoginForm
          onSubmit={vi.fn().mockResolvedValue({ ok: false, reason })}
          onSuccess={vi.fn()}
        />,
      );
      await fillStep1(user);
      await user.type(screen.getByLabelText(/Mã 6 số/), '111111');
      await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));

      expect(screen.getByRole('alert')).toHaveTextContent(LOGIN_ERRORS[reason]);
      expect(screen.getByLabelText(/Mã 6 số/)).toHaveValue('');
    },
  );

  it('báo hết phiên khi bị đẩy về từ ?expired=1', () => {
    render(<LoginForm expired onSubmit={vi.fn()} onSuccess={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('hết hạn');
  });
});
