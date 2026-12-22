import {
  BadGatewayException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { GitHubAppError, type PullRequests } from '@agentic-pm/github-app';
import { parseGithubRepoUrl } from '@agentic-pm/shared';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';
import { GatesService } from '../gates/gates.service.js';
import { PULL_REQUESTS } from '../github/tokens.js';
import { ProjectsService } from '../projects/projects.service.js';
import type { ReviewViewDto, TaskDiffDto } from './review-view.dto.js';
import { ReviewsService } from './reviews.service.js';

const PR_URL = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)\/?$/;

/** UI-05: dữ liệu một lần cho màn hình duyệt task, và diff PR qua GitHub App. */
@Injectable()
export class ReviewViewService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(PULL_REQUESTS) private readonly pulls: PullRequests | null,
    private readonly projects: ProjectsService,
    private readonly gates: GatesService,
    private readonly reviews: ReviewsService,
  ) {}

  private db() {
    return this.projects.db();
  }

  private async load(taskId: string) {
    const task = await this.db().task.findUnique({
      where: { id: taskId },
      include: {
        phase: { include: { project: true, gate: { select: { id: true } } } },
        runs: {
          orderBy: { startedAt: 'desc' },
          take: 1,
          include: { skillVersion: { select: { version: true } } },
        },
      },
    });
    if (!task) throw new NotFoundException('Không tìm thấy task');
    return task;
  }

  async view(taskId: string): Promise<ReviewViewDto> {
    const task = await this.load(taskId);
    const { project } = task.phase;
    const run = task.runs[0] ?? null;
    const rows = await this.db().artifact.findMany({
      where: { run: { taskId } },
      orderBy: [{ pathOrUri: 'asc' }, { version: 'desc' }],
    });
    const artifacts: ReviewViewDto['artifacts'] = [];
    for (const a of rows) {
      if (artifacts.at(-1)?.path === a.pathOrUri) continue;
      artifacts.push({
        id: a.id,
        path: a.pathOrUri,
        type: a.type,
        version: a.version,
        approved: a.approved,
      });
    }
    const gateId = task.phase.gate?.id;
    return {
      task: {
        id: task.id,
        title: task.title,
        description: task.description,
        status: task.status,
        agentRole: task.agentRole,
        skill: task.skill,
        priority: task.priority,
        attempt: task.attempt,
        phase: task.phase.code,
        updatedAt: task.updatedAt,
      },
      project: { id: project.id, code: project.code, name: project.name, status: project.status },
      run: run && {
        id: run.id,
        model: run.model,
        summary: run.summary,
        tokensIn: run.tokensIn,
        tokensOut: run.tokensOut,
        costUsd: run.costUsd.toNumber(),
        prUrl: run.prUrl,
        skillVersion: run.skillVersion ? `${task.skill}@${run.skillVersion.version}` : null,
        startedAt: run.startedAt,
        endedAt: run.endedAt,
      },
      artifacts,
      gate: gateId ? await this.gates.get(gateId) : null,
      reviews: await this.reviews.history(taskId),
    };
  }

  async diff(taskId: string): Promise<TaskDiffDto> {
    const github = this.config.github;
    if (!github || !this.pulls) throw new ServiceUnavailableException('Chưa cấu hình GitHub App');
    const task = await this.load(taskId);
    const prUrl = task.runs[0]?.prUrl ?? null;
    if (!prUrl) return { prUrl: null, files: [], truncated: false };

    const m = PR_URL.exec(prUrl);
    const repoUrl = task.phase.project.repoUrl;
    const repo = repoUrl ? parseGithubRepoUrl(repoUrl, github.org) : null;
    if (!m || !repo || m[1]?.toLowerCase() !== repo.owner || m[2] !== repo.repo) {
      throw new ConflictException('PR không thuộc repo của dự án');
    }
    try {
      const out = await this.pulls.files({ repo: repo.repo, number: Number(m[3]) });
      return { prUrl, ...out };
    } catch (e) {
      if (e instanceof GitHubAppError) throw new BadGatewayException('GitHub không trả diff PR');
      throw e;
    }
  }
}
