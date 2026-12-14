/** Phân quyền API (API-02, design mục 13). Hàm thuần, guard gọi lại. */

export const API_ROLES = ['pm', 'scheduler', 'runner', 'reporter'] as const;
export type ApiRole = (typeof API_ROLES)[number];
export const SERVICE_ROLES = ['scheduler', 'runner', 'reporter'] as const;
export type ServiceRole = (typeof SERVICE_ROLES)[number];

export interface Principal {
  kind: 'user' | 'service';
  id: string;
  role: ApiRole;
  name: string;
}

export interface RouteAccess {
  isPublic?: boolean;
  /** Không khai báo = chỉ PM (mặc định chặn). */
  roles?: readonly ApiRole[];
}

export type AccessDecision = 'ok' | 'unauthenticated' | 'forbidden';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function authorize(
  principal: Principal | null,
  access: RouteAccess,
  method: string,
): AccessDecision {
  if (access.isPublic) return 'ok';
  if (!principal) return 'unauthenticated';
  // Reporter (Hermes) chỉ đọc, kể cả khi route có liệt kê reporter.
  if (principal.role === 'reporter' && !READ_METHODS.has(method.toUpperCase())) return 'forbidden';
  const roles = access.roles ?? ['pm'];
  return roles.includes(principal.role) ? 'ok' : 'forbidden';
}
