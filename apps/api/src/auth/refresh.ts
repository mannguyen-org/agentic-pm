export interface RefreshState {
  expiresAt: Date;
  revokedAt: Date | null;
  rotatedAt: Date | null;
}

export type RefreshDecision = 'ok' | 'unknown' | 'expired' | 'revoked' | 'reused';

/**
 * Refresh token dùng một lần: đã xoay mà bị dùng lại = dấu hiệu bị đánh cắp → thu hồi cả họ.
 * Thứ tự: reused trước revoked (token đã xoay rồi mới bị thu hồi cả họ vẫn tính là reused).
 */
export function evaluateRefresh(session: RefreshState | null, now: Date): RefreshDecision {
  if (!session) return 'unknown';
  if (session.rotatedAt) return 'reused';
  if (session.revokedAt) return 'revoked';
  if (session.expiresAt.getTime() <= now.getTime()) return 'expired';
  return 'ok';
}
