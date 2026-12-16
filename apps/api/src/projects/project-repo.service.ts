import {
  BadGatewayException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { GitHubAppError, RepoConflictError, type RepoBootstrapper } from '@agentic-pm/github-app';
import {
  codeownersFile,
  PROJECT_LABELS,
  projectRepoName,
  REQUIRED_CHECK,
} from '@agentic-pm/shared';
import type { Principal } from '../auth/policy.js';
import { writeAudit } from '../common/audit.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';
import { REPO_BOOTSTRAPPER } from '../github/tokens.js';
import { ProjectsService } from './projects.service.js';

export type RepoBootstrapStatus = 'created' | 'adopted' | 'exists' | 'failed' | 'skipped';

export interface RepoBootstrapOutcome {
  status: RepoBootstrapStatus;
  warnings: string[];
  error: string | null;
}

const NOT_CONFIGURED = 'Chưa cấu hình GITHUB_TEMPLATE_REPO hoặc GitHub App: chưa tạo repo';

/** GH-03: tạo repo GitHub cho dự án từ repo template (Orchestrator, quyền administration). */
@Injectable()
export class ProjectRepoService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(REPO_BOOTSTRAPPER) private readonly bootstrapper: RepoBootstrapper | null,
    private readonly projects: ProjectsService,
  ) {}

  /**
   * `soft`: gọi ngay sau khi tạo dự án, lỗi GitHub không làm hỏng việc tạo dự án (trả status failed).
   * Không soft (endpoint gọi lại): lỗi thành HTTP 409/502/503.
   */
  async bootstrap(
    projectId: string,
    actor: Principal,
    opts: { soft: boolean },
  ): Promise<RepoBootstrapOutcome> {
    const github = this.config.github;
    const db = this.projects.db();
    const project = await db.project.findUnique({ where: { id: projectId } });
    if (!project) throw new NotFoundException('Không tìm thấy dự án');
    if (project.repoUrl) return { status: 'exists', warnings: [], error: null };
    if (!github || !this.bootstrapper) {
      if (opts.soft) return { status: 'skipped', warnings: [NOT_CONFIGURED], error: null };
      throw new ServiceUnavailableException(NOT_CONFIGURED);
    }

    const repo = projectRepoName(project.code);
    let result;
    try {
      result = await this.bootstrapper.bootstrap({
        name: repo,
        description: `${project.code} · ${project.name}`.slice(0, 350),
        codeowners: github.pmLogin ? codeownersFile(github.pmLogin) : null,
        labels: PROJECT_LABELS,
        requiredCheck: REQUIRED_CHECK,
      });
    } catch (e) {
      if (!(e instanceof GitHubAppError) && !(e instanceof RepoConflictError)) throw e;
      const status = e instanceof GitHubAppError ? e.status : 409;
      await writeAudit(db, actor, 'project.repo_bootstrap_failed', 'project', projectId, {
        repo,
        status,
        error: e.message,
      });
      if (opts.soft) return { status: 'failed', warnings: [], error: e.message };
      if (e instanceof RepoConflictError) throw new ConflictException(e.message);
      throw new BadGatewayException(e.message);
    }

    await db.$transaction(async (tx) => {
      await tx.project.update({ where: { id: projectId }, data: { repoUrl: result.repoUrl } });
      await writeAudit(tx, actor, 'project.repo_bootstrap', 'project', projectId, {
        repo,
        repoUrl: result.repoUrl,
        created: result.created,
        warnings: result.warnings,
      });
    });
    return {
      status: result.created ? 'created' : 'adopted',
      warnings: result.warnings,
      error: null,
    };
  }
}
