import { createSign } from 'node:crypto';
import { z } from 'zod';

/**
 * Installation token ngắn hạn của GitHub App `agentic-pm-bot` (GH-02).
 *
 * Quy tắc bảo mật:
 * - Token luôn thu hẹp về **đúng 1 repo** và **chỉ các quyền được xin**.
 * - Runner/agent chỉ xin `contents`, `pull_requests` (và quyền đọc). Không bao giờ có `administration`.
 * - `administration` chỉ cấp khi gọi với `{ privileged: true }`, dành cho Orchestrator (GH-03).
 * - Không log token hay JWT.
 */

/** Địa chỉ REST mặc định; QA-01 cho phép đổi (GITHUB_API_URL) để E2E trỏ sang GitHub giả. */
export const GITHUB_API_DEFAULT = 'https://api.github.com';

/** Base URL không có dấu / cuối. */
export function githubApiBase(url?: string): string {
  return (url ?? GITHUB_API_DEFAULT).replace(/\/+$/, '');
}
const REFRESH_BEFORE_MS = 5 * 60_000;

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export const RepoNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9._-]{1,100}$/, 'Tên repo không hợp lệ (chỉ tên, không kèm owner)')
  .refine((s) => s !== '.' && s !== '..', 'Tên repo không hợp lệ');

export const RepoPermissionsSchema = z
  .object({
    contents: z.enum(['read', 'write']).optional(),
    pull_requests: z.enum(['read', 'write']).optional(),
    checks: z.literal('read').optional(),
    actions: z.literal('read').optional(),
    metadata: z.literal('read').optional(),
    administration: z.enum(['read', 'write']).optional(),
  })
  .strict();

export type RepoPermissions = z.infer<typeof RepoPermissionsSchema>;

export interface RepoToken {
  token: string;
  expiresAt: Date;
  repo: string;
  permissions: RepoPermissions;
}

export interface RepoTokenProvider {
  getRepoToken(
    repo: string,
    permissions: RepoPermissions,
    opts?: { privileged?: boolean },
  ): Promise<RepoToken>;
}

/** GH-03: token cấp installation (không thu hẹp repo), chỉ Orchestrator, cho bước repo đích chưa tồn tại. */
export interface OrgTokenProvider {
  getOrgToken(
    permissions: RepoPermissions,
    opts: { privileged: true },
  ): Promise<{ token: string; expiresAt: Date }>;
}

export interface ProviderOptions {
  appId: string;
  privateKeyPem: string;
  org: string;
  fetch?: FetchLike;
  nowMs?: () => number;
  /** QA-01: mặc định https://api.github.com. */
  apiUrl?: string;
}

export class GitHubAppError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'GitHubAppError';
  }
}

const b64url = (v: string | Buffer) => Buffer.from(v).toString('base64url');

/** JWT RS256 của App: iat lùi 60s chống lệch giờ, hết hạn sau 9 phút (GitHub cho tối đa 10). */
export function createAppJwt(o: { appId: string; privateKeyPem: string; nowMs: number }): string {
  const iat = Math.floor(o.nowMs / 1000) - 60;
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify({ iat, exp: iat + 540, iss: o.appId }));
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  return `${header}.${payload}.${signer.sign(o.privateKeyPem).toString('base64url')}`;
}

const InstallationSchema = z.object({ id: z.number() });
const AccessTokenSchema = z.object({ token: z.string(), expires_at: z.string() });

export function createRepoTokenProvider(o: ProviderOptions): RepoTokenProvider & OrgTokenProvider {
  const fetchFn: FetchLike = o.fetch ?? ((url, init) => fetch(url, init));
  const now = o.nowMs ?? Date.now;
  const API = githubApiBase(o.apiUrl);
  const cache = new Map<string, RepoToken>();
  let installationId: number | undefined;

  async function call(method: string, path: string, body?: unknown): Promise<unknown> {
    const jwt = createAppJwt({ appId: o.appId, privateKeyPem: o.privateKeyPem, nowMs: now() });
    const res = await fetchFn(`${API}${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${jwt}`,
        'x-github-api-version': '2022-11-28',
        'user-agent': 'agentic-pm-bot',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const msg = text.replace(/ey[A-Za-z0-9_-]{10,}\S*/g, '<redacted>').slice(0, 200);
      throw new GitHubAppError(`GitHub ${method} ${path} → ${res.status}: ${msg}`, res.status);
    }
    return res.json();
  }

  async function getInstallationId(): Promise<number> {
    if (installationId === undefined) {
      const data = InstallationSchema.parse(
        await call('GET', `/orgs/${encodeURIComponent(o.org)}/installation`),
      );
      installationId = data.id;
    }
    return installationId;
  }

  return {
    async getOrgToken(permissions, opts) {
      if (opts?.privileged !== true) {
        throw new Error('Token cấp installation chỉ cấp khi privileged = true (Orchestrator)');
      }
      const perms = RepoPermissionsSchema.parse(permissions);
      const id = await getInstallationId();
      // Không cache: chỉ dùng cho thao tác hiếm (tạo repo), xin xong dùng ngay.
      const data = AccessTokenSchema.parse(
        await call('POST', `/app/installations/${id}/access_tokens`, {
          permissions: { ...perms, metadata: 'read' },
        }),
      );
      return { token: data.token, expiresAt: new Date(data.expires_at) };
    },
    async getRepoToken(repo, permissions, opts) {
      const name = RepoNameSchema.parse(repo);
      const perms = RepoPermissionsSchema.parse(permissions);
      if (perms.administration && !opts?.privileged) {
        throw new Error('Quyền administration chỉ cấp khi privileged = true (Orchestrator)');
      }
      const effective: RepoPermissions = { ...perms, metadata: 'read' };
      const key = `${name}|${JSON.stringify(Object.entries(effective).sort(([a], [b]) => a.localeCompare(b)))}`;

      const cached = cache.get(key);
      if (cached && cached.expiresAt.getTime() - now() > REFRESH_BEFORE_MS) return cached;

      const id = await getInstallationId();
      const data = AccessTokenSchema.parse(
        await call('POST', `/app/installations/${id}/access_tokens`, {
          repositories: [name],
          permissions: effective,
        }),
      );
      const t: RepoToken = {
        token: data.token,
        expiresAt: new Date(data.expires_at),
        repo: name,
        permissions: effective,
      };
      cache.set(key, t);
      return t;
    },
  };
}
