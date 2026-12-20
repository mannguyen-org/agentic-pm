'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import type { LoginFailure, LoginInput, LoginOutcome } from '@/lib/auth/session';

export const LOGIN_ERRORS: Record<LoginFailure, string> = {
  invalid: 'Email, mật khẩu hoặc mã không đúng. Sai 5 lần thì khoá 15 phút.',
  throttled: 'Thử quá nhiều lần. Vui lòng thử lại sau 15 phút.',
  network: 'Không kết nối được API. Kiểm tra mạng rồi thử lại.',
  server: 'API đang lỗi. Thử lại sau ít phút.',
};

const FIELD =
  'w-full rounded-2xl border border-white/60 bg-white/75 px-4 py-3 text-base text-ink outline-none focus:border-accent';

type Props = {
  onSubmit: (input: LoginInput) => Promise<LoginOutcome>;
  onSuccess: () => void;
  expired?: boolean;
};

/**
 * Đăng nhập 2 bước trên giao diện (email + mật khẩu → mã 2FA) nhưng chỉ gửi MỘT request
 * POST /auth/login, vì API kiểm cả ba trường cùng lúc (không lộ email nào tồn tại).
 */
export function LoginForm({ onSubmit, onSuccess, expired = false }: Props) {
  const [step, setStep] = useState<1 | 2>(1);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function next(e: FormEvent): void {
    e.preventDefault();
    setError(null);
    setStep(2);
  }

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const out = await onSubmit({ email: email.trim(), password, totp });
    setBusy(false);
    if (out.ok) {
      onSuccess();
      return;
    }
    setError(LOGIN_ERRORS[out.reason]);
    setTotp('');
    // Sai thông tin thì quay lại bước 1 (không biết sai ở trường nào); lỗi khác giữ ở bước 2.
    if (out.reason === 'invalid') setStep(1);
  }

  return (
    <section
      className="glass w-full max-w-[400px] rounded-[28px] px-7 py-8"
      aria-labelledby="login-title"
    >
      <div className="mb-5 flex items-center gap-3">
        <span className="flex size-11 items-center justify-center rounded-2xl bg-linear-to-b from-[#3b98ff] to-[#0a6cff] text-white">
          <Icon name="logo" size={22} />
        </span>
        <div>
          <h1 id="login-title" className="m-0 text-[22px] font-bold">
            Agentic PM Studio
          </h1>
          <p className="m-0 text-sm text-ink-2">
            {step === 1 ? 'Đăng nhập PM Console' : 'Bước 2/2 · Xác thực 2 lớp'}
          </p>
        </div>
      </div>

      {expired && !error ? (
        <p
          role="status"
          className="mb-4 rounded-2xl bg-tone-orange-bg px-4 py-3 text-sm text-tone-orange-fg"
        >
          Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="mb-4 rounded-2xl bg-tone-red-bg px-4 py-3 text-sm text-tone-red-fg"
        >
          {error}
        </p>
      ) : null}

      {step === 1 ? (
        <form onSubmit={next} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Email
            <input
              className={FIELD}
              type="email"
              name="email"
              autoComplete="username"
              required
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Mật khẩu
            <input
              className={FIELD}
              type="password"
              name="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <Button type="submit" variant="primary" size="lg" className="mt-2">
            Tiếp tục
          </Button>
        </form>
      ) : (
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Mã 6 số từ ứng dụng xác thực
            <input
              className={`${FIELD} text-center font-mono text-2xl tracking-[0.4em]`}
              name="totp"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              required
              autoFocus
              value={totp}
              onChange={(e) => setTotp(e.target.value.replace(/\D/g, '').slice(0, 6))}
            />
          </label>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            className="mt-2"
            disabled={busy || totp.length !== 6}
          >
            {busy ? 'Đang đăng nhập…' : 'Đăng nhập'}
          </Button>
          <Button variant="glass" onClick={() => setStep(1)} disabled={busy}>
            Quay lại
          </Button>
        </form>
      )}
    </section>
  );
}
