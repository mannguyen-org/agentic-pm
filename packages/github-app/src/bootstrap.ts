import { z } from 'zod';
import {
  type FetchLike,
  GitHubAppError,
  githubApiBase,
  type OrgTokenProvider,
  RepoNameSchema,
  type RepoTokenProvider,
} from './token.js';

/**
 * GH-03: tạo repo dự án từ repo template, rồi đặt labels, CODEOWNERS, branch protection.
 *
 * - Bước tạo repo dùng token cấp installation (repo đích chưa có nên không thu hẹp được),
 *   chỉ quyền `administration: write` + `contents: read`. Mọi bước sau dùng token thu hẹp đúng repo mới.
 * - Gọi lại an toàn: repo đã sinh từ đúng template thì nhận lại; labels có rồi thì cập nhật;
 *   CODEOWNERS giống rồi thì bỏ qua.
 * - Gói GitHub Free không cho branch protection trên repo private (403): trả cảnh báo, không lỗi.
 */

const READY_ATTEMPTS = 15;
const READY_DELAY_MS = 1_000;
const CODEOWNERS_PATH = '.github/CODEOWNERS';

export class RepoConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RepoConflictError';
  }
}

export interface RepoBootstrapInput {
  /** Tên repo (không kèm owner). */
  name: string;
  description: string;
  /** Nội dung `.github/CODEOWNERS`; null = không ghi, protection không đòi code owner. */
  codeowners: string | null;
  labels: ReadonlyArray<{ name: string; color: string; description: string }>;
  /** Tên check CI bắt buộc xanh trước khi merge. */
  requiredCheck: string;
}

export interface RepoBootstrapResult {
  repoUrl: string;
  /** false = repo đã có sẵn (sinh từ template ở lần gọi trước), được nhận lại. */
  created: boolean;
  defaultBranch: string;
  warnings: string[];
}

export interface RepoBootstrapper {
  bootstrap(input: RepoBootstrapInput): Promise<RepoBootstrapResult>;
}

const RepoSchema = z.object({
  default_branch: z.string().min(1),
  template_repository: z.object({ full_name: z.string() }).nullish(),
});
const ContentSchema = z.object({ sha: z.string(), content: z.string() });

export function createRepoBootstrapper(o: {
  tokens: RepoTokenProvider & OrgTokenProvider;
  owner: string;
  templateRepo: string;
  fetch?: FetchLike;
  /** QA-01: mặc định https://api.github.com. */
  apiUrl?: string;
  sleep?: (ms: number) => Promise<void>;
}): RepoBootstrapper {
  const fetchFn: FetchLike = o.fetch ?? ((url, init) => fetch(url, init));
  const API = githubApiBase(o.apiUrl);
  const sleep = o.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const template = RepoNameSchema.parse(o.templateRepo);
  const owner = encodeURIComponent(o.owner);

  /** Gọi GitHub; trả Response nếu status nằm trong `allow`, còn lại ném lỗi (đã che token). */
  async function gh(
    token: string,
    method: string,
    path: string,
    body?: unknown,
    allow: readonly number[] = [],
  ): Promise<Response> {
    const res = await fetchFn(`${API}${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        'user-agent': 'agentic-pm-bot',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (res.ok || allow.includes(res.status)) return res;
    const text = await res.text().catch(() => '');
    const msg = text.replaceAll(token, '<redacted>').slice(0, 200);
    throw new GitHubAppError(`GitHub ${method} ${path} → ${res.status}: ${msg}`, res.status);
  }

  return {
    async bootstrap(input) {
      const name = RepoNameSchema.parse(input.name);
      const base = `/repos/${owner}/${name}`;
      const templateFull = `${o.owner}/${template}`.toLowerCase();
      const warnings: string[] = [];

      // 1. Tạo repo từ template (hoặc nhận lại repo đã sinh từ đúng template).
      const org = await o.tokens.getOrgToken(
        { administration: 'write', contents: 'read' },
        { privileged: true },
      );
      const existing = await gh(org.token, 'GET', base, undefined, [404]);
      let created = false;
      let defaultBranch: string;
      if (existing.status === 404) {
        const res = await gh(org.token, 'POST', `/repos/${owner}/${template}/generate`, {
          owner: o.owner,
          name,
          description: input.description,
          private: true,
          include_all_branches: false,
        });
        defaultBranch = RepoSchema.parse(await res.json()).default_branch;
        created = true;
      } else {
        const repo = RepoSchema.parse(await existing.json());
        const from = repo.template_repository?.full_name.toLowerCase();
        if (from !== templateFull) {
          throw new RepoConflictError(
            `Repo ${o.owner}/${name} đã tồn tại và không sinh từ ${o.owner}/${template}: đổi code dự án hoặc xử lý repo đó trước`,
          );
        }
        defaultBranch = repo.default_branch;
      }

      // 2. Token thu hẹp đúng repo mới cho các bước còn lại.
      const { token } = await o.tokens.getRepoToken(
        name,
        { administration: 'write', contents: 'write', pull_requests: 'write' },
        { privileged: true },
      );
      const branch = encodeURIComponent(defaultBranch);

      // 3. Generate chạy nền: chờ nhánh mặc định xuất hiện.
      for (let i = 0; ; i += 1) {
        const r = await gh(token, 'GET', `${base}/branches/${branch}`, undefined, [404, 409]);
        if (r.ok) break;
        if (i + 1 >= READY_ATTEMPTS) {
          throw new GitHubAppError(
            `Repo ${o.owner}/${name} chưa sẵn sàng sau ${READY_ATTEMPTS} lần chờ: thử lại sau`,
            504,
          );
        }
        await sleep(READY_DELAY_MS);
      }

      // 4. Labels: tạo, có rồi (422) thì cập nhật màu + mô tả.
      for (const l of input.labels) {
        const r = await gh(token, 'POST', `${base}/labels`, l, [422]);
        if (r.status === 422) {
          await gh(token, 'PATCH', `${base}/labels/${encodeURIComponent(l.name)}`, {
            color: l.color,
            description: l.description,
          });
        }
      }

      // 5. CODEOWNERS (trước protection, vì sau đó commit thẳng vào nhánh mặc định bị chặn).
      if (input.codeowners !== null) {
        const path = `${base}/contents/${CODEOWNERS_PATH}`;
        const cur = await gh(token, 'GET', `${path}?ref=${branch}`, undefined, [404]);
        let sha: string | undefined;
        let same = false;
        if (cur.ok) {
          const c = ContentSchema.parse(await cur.json());
          sha = c.sha;
          same = Buffer.from(c.content, 'base64').toString('utf8') === input.codeowners;
        }
        if (!same) {
          await gh(token, 'PUT', path, {
            message: 'chore: CODEOWNERS, PM duyệt mọi thay đổi (GH-03)',
            content: Buffer.from(input.codeowners, 'utf8').toString('base64'),
            branch: defaultBranch,
            ...(sha ? { sha } : {}),
          });
        }
      }

      // 6. Branch protection: qua PR, CI xanh, PM duyệt, cấm force-push và xoá nhánh.
      const prot = await gh(
        token,
        'PUT',
        `${base}/branches/${branch}/protection`,
        {
          required_status_checks: { strict: true, checks: [{ context: input.requiredCheck }] },
          enforce_admins: false,
          required_pull_request_reviews: {
            required_approving_review_count: 1,
            require_code_owner_reviews: input.codeowners !== null,
            dismiss_stale_reviews: true,
          },
          restrictions: null,
          allow_force_pushes: false,
          allow_deletions: false,
          required_linear_history: false,
        },
        [403],
      );
      if (prot.status === 403) {
        const text = (await prot.text().catch(() => '')).replaceAll(token, '<redacted>');
        const hint = /upgrade|pro|public/i.test(text)
          ? 'gói GitHub Free không hỗ trợ cho repo private'
          : 'App thiếu quyền administration: write';
        warnings.push(
          `Không đặt được branch protection cho ${defaultBranch} (403): ${hint}. CI vẫn chạy trên mọi PR.`,
        );
      }

      return {
        repoUrl: `https://github.com/${o.owner}/${name}`,
        created,
        defaultBranch,
        warnings,
      };
    },
  };
}
