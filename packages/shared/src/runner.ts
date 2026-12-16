/** Quy ước chung giữa API và runner (RUN-02). */
import { z } from 'zod';

/** Branch agent làm việc trên repo dự án. */
export function agentBranch(taskId: string): string {
  return `agent/${taskId}`;
}

/** Runner ghi heartbeat lên Redis mỗi 30 giây; key hết hạn sau 90 giây (watchdog SCH-01 đọc). */
export const HEARTBEAT_INTERVAL_MS = 30_000;
export const HEARTBEAT_TTL_S = 90;

export function heartbeatKeys(prefix: string) {
  return {
    runner: (runnerId: string) => `${prefix}:runner:${runnerId}`,
    run: (taskId: string) => `${prefix}:run:${taskId}`,
  };
}

const NAME = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * Repo dự án phải là `https://github.com/<org>/<repo>` thuộc đúng org của GitHub App.
 * Trả owner viết thường theo org đã cấu hình; null nếu không hợp lệ.
 */
export function parseGithubRepoUrl(
  url: string,
  org: string,
): { owner: string; repo: string } | null {
  const m = /^https:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url);
  if (!m) return null;
  const [, owner = '', repo = ''] = m;
  if (owner.toLowerCase() !== org.toLowerCase()) return null;
  if (!NAME.test(repo) || repo === '.' || repo === '..') return null;
  return { owner: org, repo };
}

/** Phản hồi của `POST /tasks/:id/repo-access`: token cài đặt thu hẹp 1 repo, ngắn hạn. */
export const repoAccessSchema = z
  .object({
    cloneUrl: z.url(),
    token: z.string().min(1),
    expiresAt: z.iso.datetime(),
    branch: z.string().min(1),
    /** SKL-01: token chỉ đọc repo skills; null = API chưa cấu hình SKILLS_REPO. */
    skills: z
      .object({ cloneUrl: z.url(), token: z.string().min(1), expiresAt: z.iso.datetime() })
      .strict()
      .nullable()
      .default(null),
  })
  .strict();
export type RepoAccess = z.infer<typeof repoAccessSchema>;
