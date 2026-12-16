import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { RepoTokenProvider } from '@agentic-pm/github-app';
import { agentBranch, parseGithubRepoUrl, type RepoAccess } from '@agentic-pm/shared';
import type { Principal } from '../auth/policy.js';
import { writeAudit } from '../common/audit.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { REPO_TOKENS } from './tokens.js';

/** Runner/agent chỉ được ghi code và mở PR; không bao giờ có administration (GH-02). */
const RUNNER_PERMISSIONS = { contents: 'write', pull_requests: 'write' } as const;
/** SKL-01: runner chỉ đọc repo skills. */
const SKILLS_PERMISSIONS = { contents: 'read' } as const;

@Injectable()
export class RepoAccessService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(REPO_TOKENS) private readonly tokens: RepoTokenProvider | null,
    private readonly prisma: PrismaService,
  ) {}

  /** Token thu hẹp đúng repo của dự án, chỉ khi task đang chạy. Audit không chứa token. */
  async grant(taskId: string, actor: Principal): Promise<RepoAccess> {
    const github = this.config.github;
    if (!github || !this.tokens) {
      throw new ServiceUnavailableException('Chưa cấu hình GitHub App (GITHUB_*)');
    }
    const db = this.prisma.client as PrismaClient;
    const task = await db.task.findUnique({
      where: { id: taskId },
      include: { phase: { select: { projectId: true, project: { select: { repoUrl: true } } } } },
    });
    if (!task) throw new NotFoundException('Không tìm thấy task');
    if (task.status !== 'running') {
      throw new ConflictException(`Task đang ở trạng thái ${task.status}, chỉ cấp khi running`);
    }
    const repoUrl = task.phase.project.repoUrl;
    if (!repoUrl) throw new ConflictException('Dự án chưa có repo');
    const repo = parseGithubRepoUrl(repoUrl, github.org);
    if (!repo) throw new ConflictException(`Repo của dự án không thuộc org ${github.org}`);

    const t = await this.tokens.getRepoToken(repo.repo, RUNNER_PERMISSIONS);
    const fullName = `${repo.owner}/${repo.repo}`;
    // SKL-01: repo skills chỉ đọc, token riêng (không gộp quyền với repo dự án).
    const skillsName = github.skillsRepo ? `${github.org}/${github.skillsRepo}` : null;
    const s = github.skillsRepo
      ? await this.tokens.getRepoToken(github.skillsRepo, SKILLS_PERMISSIONS)
      : null;
    await writeAudit(db, actor, 'repo.access', 'task', taskId, {
      repo: fullName,
      permissions: RUNNER_PERMISSIONS,
      expiresAt: t.expiresAt.toISOString(),
      ...(skillsName ? { skillsRepo: skillsName } : {}),
    });
    return {
      cloneUrl: `https://github.com/${fullName}.git`,
      token: t.token,
      expiresAt: t.expiresAt.toISOString(),
      branch: agentBranch(taskId),
      skills:
        s && skillsName
          ? {
              cloneUrl: `https://github.com/${skillsName}.git`,
              token: s.token,
              expiresAt: s.expiresAt.toISOString(),
            }
          : null,
    };
  }
}
