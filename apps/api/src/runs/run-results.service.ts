import {
  BadGatewayException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { GitHubAppError, type PullRequests } from '@agentic-pm/github-app';
import {
  type ArtifactType,
  type ArtifactUpload,
  type ArtifactUploadRequest,
  artifactContentType,
  artifactObjectKey,
  type DesignCheck,
  designPassed,
  evaluateGate,
  type GateChecklistEntry,
  type GateMetrics,
  type MockCheck,
  mockMetrics,
  mockPassed,
  parseGithubRepoUrl,
  pullRequestText,
  type RunComplete,
  type StoryCheck,
  storyMetrics,
} from '@agentic-pm/shared';
import type { Principal } from '../auth/policy.js';
import { writeAudit } from '../common/audit.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { PULL_REQUESTS } from '../github/tokens.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { OBJECT_STORAGE, type ObjectStorage } from '../storage/object-storage.js';
import { TasksService } from '../tasks/tasks.service.js';
import { lockPhase } from '../workflow/phase-sync.js';

export const ARTIFACT_UPLOAD_TTL_S = 15 * 60;

export interface ArtifactDto {
  id: string;
  path: string;
  type: string;
  version: number;
  checksum: string;
}

export interface RunCompleteDto {
  runId: string;
  taskStatus: string;
  prUrl: string | null;
  prCreated: boolean;
  artifacts: ArtifactDto[];
  questionIds: string[];
}

/** GitHub từ chối mở PR vì branch không có commit nào khác nhánh chính (task chỉ ra artifact). */
const noCommits = (e: unknown) =>
  e instanceof GitHubAppError && e.status === 422 && /No commits between/i.test(e.message);

/**
 * RUN-04: xử lý kết quả run. Runner upload artifact thẳng lên Garage bằng URL ký sẵn (2a), rồi
 * báo hoàn tất: API kiểm file trên kho, mở/cập nhật PR (1a), tạo câu hỏi cho PM (4a), ghi
 * artifact có version + checksum, chuyển task sang awaiting_review.
 */
@Injectable()
export class RunResultsService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage | null,
    @Inject(PULL_REQUESTS) private readonly pulls: PullRequests | null,
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
  ) {}

  private db(): PrismaClient {
    return this.prisma.client as PrismaClient;
  }

  private store(): ObjectStorage {
    if (!this.storage) throw new ServiceUnavailableException('Chưa cấu hình kho file (S3_*)');
    return this.storage;
  }

  private async load(runId: string) {
    const run = await this.db().agentRun.findUnique({
      where: { id: runId },
      include: {
        task: {
          select: {
            id: true,
            title: true,
            status: true,
            agentRole: true,
            phaseId: true,
            phase: { select: { projectId: true, project: { select: { repoUrl: true } } } },
          },
        },
      },
    });
    if (!run) throw new NotFoundException('Không tìm thấy run');
    return run;
  }

  /** URL PUT cho từng artifact; chỉ khi run còn mở và task đang chạy. */
  async requestUploads(
    runId: string,
    body: ArtifactUploadRequest,
    actor: Principal,
  ): Promise<{ uploads: ArtifactUpload[] }> {
    const store = this.store();
    const run = await this.load(runId);
    if (run.endedAt) throw new ConflictException('Run đã kết thúc');
    if (run.task.status !== 'running') {
      throw new ConflictException(`Task đang ở trạng thái ${run.task.status}`);
    }
    const projectId = run.task.phase.projectId;
    const uploads: ArtifactUpload[] = [];
    for (const f of body.files) {
      const contentType = artifactContentType(f.path);
      const key = artifactObjectKey(projectId, runId, f.path);
      uploads.push({
        path: f.path,
        contentType,
        url: await store.presignPut(key, contentType, ARTIFACT_UPLOAD_TTL_S),
      });
    }
    await writeAudit(this.db(), actor, 'run.artifact_upload', 'agent_run', runId, {
      taskId: run.taskId,
      files: body.files.map((f) => ({ path: f.path, type: f.type, size: f.size })),
    });
    return { uploads };
  }

  /** Runner báo run thành công (sau finish): PR + artifact + câu hỏi → task awaiting_review. */
  async complete(runId: string, body: RunComplete, actor: Principal): Promise<RunCompleteDto> {
    const run = await this.load(runId);
    if (!run.endedAt || run.exitStatus !== 'success') {
      throw new ConflictException('Chỉ hoàn tất run đã đóng với success');
    }
    if (run.summary !== null) throw new ConflictException('Run đã hoàn tất trước đó');
    const task = run.task;
    if (task.status !== 'running') {
      throw new ConflictException(`Task đang ở trạng thái ${task.status}, không hoàn tất được`);
    }
    const { result } = body;
    const projectId = task.phase.projectId;

    // 1. Artifact phải có trên kho; checksum do API tự băm.
    const files: Array<{ path: string; type: ArtifactType; sha256: string }> = [];
    if (result.artifacts.length) {
      const store = this.store();
      for (const a of result.artifacts) {
        const stat = await store.stat(artifactObjectKey(projectId, runId, a.path));
        if (!stat) {
          throw new UnprocessableEntityException(`Chưa thấy artifact ${a.path} trên kho`);
        }
        files.push({ path: a.path, type: a.type, sha256: stat.sha256 });
      }
    }

    // 2. PR cho branch của agent.
    const pr = await this.openPullRequest(run, result, body);

    // 3. Ghi kết quả trong một transaction.
    const { artifacts, questionIds } = await this.db().$transaction(async (tx) => {
      const artifacts: ArtifactDto[] = [];
      for (const f of files) {
        const last = await tx.artifact.findFirst({
          where: { projectId, pathOrUri: f.path },
          orderBy: { version: 'desc' },
          select: { version: true },
        });
        const a = await tx.artifact.create({
          data: {
            runId,
            projectId,
            type: f.type,
            pathOrUri: f.path,
            version: (last?.version ?? 0) + 1,
            checksum: f.sha256,
          },
        });
        artifacts.push({
          id: a.id,
          path: a.pathOrUri,
          type: a.type,
          version: a.version,
          checksum: a.checksum,
        });
      }
      const questionIds: string[] = [];
      for (const oq of result.open_questions) {
        const q = await tx.question.create({
          data: {
            projectId,
            text: `${oq.text}\n\n(Agent ${task.agentRole}, task "${task.title}")`,
            blocking: oq.blocking,
          },
        });
        questionIds.push(q.id);
      }
      if (body.storyCheck)
        await this.recordStoryCheck(tx, actor, task.phaseId, runId, body.storyCheck);
      if (body.mockCheck)
        await this.recordMockCheck(tx, actor, task.phaseId, runId, body.mockCheck);
      await tx.agentRun.update({
        where: { id: runId },
        data: { summary: result.summary, prUrl: pr?.url ?? null },
      });
      await writeAudit(tx, actor, 'run.complete', 'agent_run', runId, {
        taskId: task.id,
        prUrl: pr?.url ?? null,
        prCreated: pr?.created ?? false,
        artifacts: artifacts.map((a) => ({ path: a.path, version: a.version })),
        questions: questionIds.length,
        ...(result.tests_added !== undefined ? { testsAdded: result.tests_added } : {}),
        ...(result.coverage !== undefined ? { coverage: result.coverage } : {}),
        ...(body.designCheck
          ? {
              designCheck: {
                diagrams: body.designCheck.diagrams,
                rendered: body.designCheck.rendered,
                openapiFound: body.designCheck.openapi.found,
                openapiErrors: body.designCheck.openapi.errors,
                passed: designPassed(body.designCheck),
              },
            }
          : {}),
        ...(body.mockCheck
          ? {
              mockCheck: {
                screens: body.mockCheck.screens,
                shotsOk: body.mockCheck.shotsOk,
                shots: body.mockCheck.shots,
                storiesRequired: body.mockCheck.storiesRequired,
                storiesCovered: body.mockCheck.storiesCovered,
                passed: mockPassed(body.mockCheck),
              },
            }
          : {}),
      });
      return { artifacts, questionIds };
    });

    // 4. Task → awaiting_review (state machine dùng chung, audit + domain event).
    const updated = await this.tasks.transition(task.id, { event: 'complete' }, actor);
    return {
      runId,
      taskStatus: updated.status,
      prUrl: pr?.url ?? null,
      prCreated: pr?.created ?? false,
      artifacts,
      questionIds,
    };
  }

  /**
   * SKL-03: số liệu story → gate của phase (chỉ gate có mục stories_gherkin, đang open).
   * Tick lại theo luật auto như POST /gates/:id/metrics, audit gate.metrics kèm runId.
   */
  private async recordStoryCheck(
    tx: Prisma.TransactionClient,
    actor: Principal,
    phaseId: string,
    runId: string,
    check: StoryCheck,
  ): Promise<void> {
    await lockPhase(tx, phaseId);
    const gate = await tx.gate.findUnique({ where: { phaseId } });
    const checklist = (gate?.checklist ?? []) as unknown as GateChecklistEntry[];
    if (!gate || gate.status !== 'open' || !checklist.some((i) => i.key === 'stories_gherkin')) {
      return;
    }
    const input = storyMetrics(check);
    const metrics: GateMetrics = { ...(gate.metrics as GateMetrics), ...input };
    await tx.gate.update({
      where: { id: gate.id },
      data: {
        metrics: metrics as unknown as Prisma.InputJsonValue,
        checklist: evaluateGate(checklist, metrics) as unknown as Prisma.InputJsonValue,
      },
    });
    await writeAudit(tx, actor, 'gate.metrics', 'gate', gate.id, { ...input, runId });
  }

  /**
   * SKL-06: độ phủ mock → mục G3 mock_covers_stories (gate đang open). Dự án tạo trước SKL-06 lưu
   * mục này auto=false: chuyển sang auto rồi tick theo số liệu như mục auto khác.
   */
  private async recordMockCheck(
    tx: Prisma.TransactionClient,
    actor: Principal,
    phaseId: string,
    runId: string,
    check: MockCheck,
  ): Promise<void> {
    await lockPhase(tx, phaseId);
    const gate = await tx.gate.findUnique({ where: { phaseId } });
    const stored = (gate?.checklist ?? []) as unknown as GateChecklistEntry[];
    if (!gate || gate.status !== 'open' || !stored.some((i) => i.key === 'mock_covers_stories')) {
      return;
    }
    const checklist = stored.map((i) =>
      i.key === 'mock_covers_stories' ? { ...i, auto: true } : i,
    );
    const input = mockMetrics(check);
    const metrics: GateMetrics = { ...(gate.metrics as GateMetrics), ...input };
    await tx.gate.update({
      where: { id: gate.id },
      data: {
        metrics: metrics as unknown as Prisma.InputJsonValue,
        checklist: evaluateGate(checklist, metrics) as unknown as Prisma.InputJsonValue,
      },
    });
    await writeAudit(tx, actor, 'gate.metrics', 'gate', gate.id, { ...input, runId });
  }

  private async openPullRequest(
    run: Awaited<ReturnType<RunResultsService['load']>>,
    result: RunComplete['result'],
    checks: { storyCheck?: StoryCheck; designCheck?: DesignCheck; mockCheck?: MockCheck },
  ): Promise<{ url: string; created: boolean } | null> {
    const github = this.config.github;
    if (!github || !this.pulls) {
      throw new ServiceUnavailableException('Chưa cấu hình GitHub App (GITHUB_*)');
    }
    const repoUrl = run.task.phase.project.repoUrl;
    const repo = repoUrl ? parseGithubRepoUrl(repoUrl, github.org) : null;
    if (!repo || !run.gitBranch) throw new ConflictException('Dự án chưa có repo hợp lệ');
    const text = pullRequestText({
      taskId: run.task.id,
      taskTitle: run.task.title,
      runId: run.id,
      agentRole: run.task.agentRole,
      result,
      storyCheck: checks.storyCheck,
      designCheck: checks.designCheck,
      mockCheck: checks.mockCheck,
    });
    try {
      const pr = await this.pulls.ensure({ repo: repo.repo, head: run.gitBranch, ...text });
      return { url: pr.url, created: pr.created };
    } catch (e) {
      if (noCommits(e)) return null;
      if (e instanceof GitHubAppError) throw new BadGatewayException(e.message);
      throw e;
    }
  }
}
