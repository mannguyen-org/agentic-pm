import { verifySync } from 'otplib';

export interface TotpResult {
  ok: boolean;
  /** Time step (epoch/30) của mã khớp: lưu lại để chặn dùng lại. */
  step: number | null;
}

/**
 * Kiểm tra mã TOTP 6 số, chấp nhận lệch ±30 giây (đồng hồ điện thoại).
 * Mã có step ≤ lastStep (đã dùng) bị từ chối.
 */
export function verifyTotp(
  secret: string,
  code: string,
  lastStep: number | null,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): TotpResult {
  if (!/^\d{6}$/.test(code)) return { ok: false, step: null };
  const r = verifySync({ secret, token: code, epoch: nowSeconds, epochTolerance: 30 });
  // Kiểu trả về là union HOTP|TOTP; chế độ TOTP luôn có timeStep.
  if (!r.valid || !('timeStep' in r)) return { ok: false, step: null };
  const step = r.timeStep;
  if (lastStep !== null && step <= lastStep) return { ok: false, step: null };
  return { ok: true, step };
}
