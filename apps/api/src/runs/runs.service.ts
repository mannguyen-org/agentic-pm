import { EventEmitter } from 'node:events';
import {
  BadGatewayException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  AGENT_PROFILE_DEFAULTS,
  agentBranch,
  parseSkillManifest,
  PHASE_CODES,
  type PhaseCode,
  requirementLocalNames,
  type RunContext,
  type RunInputs,
  type RunEvent,
  type RunFinish,
  runChannels,
  type SkillPin,
} from '@agentic-pm/shared';
import type { SkillsSource } from '@agentic-pm/github-app';
import { Redis } from 'ioredis';
import { markAudited } from '../audit/context.js';
import type { Principal } from '../auth/policy.js';
import { writeAudit } from '../common/audit.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ReviewsService } from '../reviews/reviews.service.js';
import { SKILLS_SOURCE } from '../github/tokens.js';
import { OBJECT_STORAGE, type ObjectStorage } from '../storage/object-storage.js';

/** SKL-02: URL tải file yêu cầu cho runner (tải ngay khi mở run). */
const INPUT_URL_TTL_S = 15 * 60;

/** Một dòng gửi qua SSE (`id` = seq để trình duyệt nối lại bằng Last-Event-ID). */
export interface SseFrame {
  id?: string;
  event?: string;
  data: unknown;
}

/** Tin trên kênh Redis của một run: event log, hoặc báo run đã đóng. */
type LiveMessage = { type: 'event'; event: RunEvent } | { type: 'end'; exitStatus: string };

const PING_MS = 25_000;

export interface RunDto {
  id: string;
  taskId: string;
  model: string;
  gitBranch: string | null;
  startedAt: string;
  endedAt: string | null;
  exitStatus: string | null;
  tokensIn: number;
  tokensOut: number;
  costUsd: string;
  cancelRequested: boolean;
}

/**
 * RUN-03: vòng đời một lần chạy agent. Postgres lưu log (1a), Redis pub/sub phát realtime và
 * chuyển lệnh huỷ cho runner (4a).
 */
@Injectable()
export class RunsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Runs');
  private pub: Redis | null = null;
  private sub: Redis | null = null;
  private readonly live = new EventEmitter().setMaxListeners(0);
  private readonly channels: ReturnType<typeof runChannels>;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly reviews: ReviewsService,
    @Inject(SKILLS_SOURCE) private readonly skills: SkillsSource | null,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage | null = null,
  ) {
    this.channels = runChannels(config.queue?.prefix ?? 'apm');
  }

  async onModuleInit(): Promise<void> {
    const q = this.config.queue;
    if (!q || !this.prisma.client) return;
    const onError = (err: Error) => this.logger.warn(`Redis: ${err.message}`);
    this.pub = new Redis(q.redisUrl, { maxRetriesPerRequest: 1 });
    this.pub.on('error', onError);
    this.sub = new Redis(q.redisUrl);
    this.sub.on('error', onError);
    this.sub.on('pmessage', (_p: string, channel: string, msg: string) =>
      this.live.emit(channel, msg),
    );
    await this.sub.psubscribe(this.channels.eventsPattern);
  }

  onModuleDestroy(): void {
    this.pub?.disconnect();
    this.sub?.disconnect();
  }

  private db(): PrismaClient {
    return this.prisma.client as PrismaClient;
  }

  /** Phát lên Redis; lỗi chỉ ghi log (log đã nằm trong Postgres). */
  private async publish(channel: string, msg: unknown): Promise<void> {
    try {
      await this.pub?.publish(channel, JSON.stringify(msg));
    } catch (e) {
      this.logger.warn(`publish ${channel}: ${(e as Error).message}`);
    }
  }

  private async openRun(id: string) {
    const run = await this.db().agentRun.findUnique({ where: { id } });
    if (!run) throw new NotFoundException('Không tìm thấy run');
    return run;
  }

  private static assertOpen(run: { endedAt: Date | null }): void {
    if (run.endedAt) throw new ConflictException('Run đã kết thúc');
  }

  /** Runner mở run cho task đang chạy: tạo agent_run, trả ngữ cảnh dựng prompt 5 lớp (3a). */
  async open(taskId: string, actor: Principal): Promise<RunContext> {
    const db = this.db();
    const task = await db.task.findUnique({
      where: { id: taskId },
      include: {
        phase: { select: { code: true, project: { select: { id: true, name: true } } } },
        reviews: { where: { decision: 'changes' }, select: { id: true }, take: 1 },
      },
    });
    if (!task) throw new NotFoundException('Không tìm thấy task');
    if (task.status !== 'running') {
      throw new ConflictException(`Task đang ở trạng thái ${task.status}, chỉ mở run khi running`);
    }
    const rework = task.reviews.length > 0;
    const feedback = rework ? (await this.reviews.feedback(taskId)).markdown : '';
    const { pin, notes } = await this.pinSkill(task.skill);
    const inputs = await this.loadInputs(task.phase.project.id, notes);
    const gates = await this.priorGates(task.phase.project.id, task.phase.code);

    const run = await db.$transaction(async (tx) => {
      const d = AGENT_PROFILE_DEFAULTS.find((p) => p.role === task.agentRole);
      const profile =
        (await tx.agentProfile.findUnique({ where: { role: task.agentRole } })) ??
        (await tx.agentProfile.create({
          data: {
            role: task.agentRole,
            name: d?.name ?? task.agentRole,
            model: d?.model ?? 'sonnet',
            allowedTools: [...(d?.allowedTools ?? [])],
            maxTurns: d?.maxTurns ?? 40,
            budgetTokens: d?.budgetTokens ?? 200_000,
          },
        }));
      // Run cũ chưa đóng (runner chết giữa chừng) → đóng với failed.
      await tx.agentRun.updateMany({
        where: { taskId, endedAt: null },
        data: { endedAt: new Date(), exitStatus: 'failed' },
      });
      // SKL-01: đồng bộ skill_version (tên + version → SHA ghim cho run này).
      let skillVersionId: string | null = null;
      if (pin) {
        const key = { skillName: pin.name, version: pin.version };
        const row = await tx.skillVersion.findUnique({ where: { skillName_version: key } });
        if (!row) {
          skillVersionId = (await tx.skillVersion.create({ data: { ...key, gitSha: pin.sha } })).id;
        } else {
          skillVersionId = row.id;
          if (row.gitSha !== pin.sha) {
            notes.push(
              `Cảnh báo: skill ${pin.name} ${pin.version} đổi nội dung (${row.gitSha.slice(0, 7)} → ${pin.sha.slice(0, 7)}) mà không tăng version`,
            );
            await tx.skillVersion.update({ where: { id: row.id }, data: { gitSha: pin.sha } });
          }
        }
      }
      const created = await tx.agentRun.create({
        data: {
          taskId,
          agentProfileId: profile.id,
          skillVersionId,
          model: profile.model,
          gitBranch: agentBranch(taskId),
        },
      });
      await writeAudit(tx, actor, 'run.open', 'agent_run', created.id, {
        taskId,
        attempt: task.attempt,
        model: profile.model,
        ...(pin ? { skill: pin } : {}),
        inputs: {
          requirementFiles: inputs.requirementFiles.length,
          questions: inputs.questions.length,
        },
      });
      return { created, profile };
    });

    return {
      runId: run.created.id,
      profile: {
        role: run.profile.role,
        name: run.profile.name,
        model: run.profile.model,
        systemPrompt: run.profile.systemPrompt,
        allowedTools: run.profile.allowedTools,
        maxTurns: run.profile.maxTurns,
      },
      task: {
        id: task.id,
        title: task.title,
        description: task.description,
        skill: task.skill,
        phase: task.phase.code,
        projectName: task.phase.project.name,
        inputRefs: Array.isArray(task.inputRefs) ? task.inputRefs : [],
        dueDate: task.dueDate?.toISOString() ?? null,
      },
      rework,
      attempt: task.attempt,
      feedback,
      skill: pin,
      notes,
      inputs,
      gates,
    };
  }

  /** SKL-04: gate của các phase trước phase của task, theo thứ tự G1 → G7. */
  private async priorGates(projectId: string, phase: PhaseCode): Promise<RunContext['gates']> {
    const before = PHASE_CODES.slice(0, PHASE_CODES.indexOf(phase));
    if (before.length === 0) return [];
    const rows = await this.db().gate.findMany({
      where: { phase: { projectId, code: { in: [...before] } } },
      select: { code: true, status: true, decidedAt: true },
      orderBy: { code: 'asc' },
    });
    return rows.map((g) => ({
      code: g.code,
      status: g.status,
      decidedAt: g.decidedAt?.toISOString() ?? null,
    }));
  }

  /**
   * SKL-02: file yêu cầu đã upload (URL GET ký sẵn, tên file an toàn) + mọi câu hỏi của dự án.
   * Chưa cấu hình kho file thì bỏ file, ghi chú vào log run.
   */
  private async loadInputs(projectId: string, notes: string[]): Promise<RunInputs> {
    const db = this.db();
    const [files, questions] = await Promise.all([
      db.requirementFile.findMany({
        where: { projectId, status: 'uploaded', sha256: { not: null } },
        orderBy: { createdAt: 'asc' },
      }),
      db.question.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } }),
    ]);
    const requirementFiles: RunInputs['requirementFiles'] = [];
    if (files.length > 0 && !this.storage) {
      notes.push(
        `Chưa cấu hình kho file (S3): agent không nhận được ${files.length} file yêu cầu của dự án`,
      );
    } else if (this.storage) {
      const names = requirementLocalNames(files);
      for (const f of files) {
        requirementFiles.push({
          id: f.id,
          filename: f.filename,
          path: names.get(f.id) ?? f.id,
          contentType: f.contentType,
          size: f.size,
          sha256: f.sha256 ?? '',
          url: await this.storage.presignGet(f.objectKey, f.filename, INPUT_URL_TTL_S),
        });
      }
    }
    return {
      requirementFiles,
      questions: questions.map((q) => ({
        id: q.id,
        text: q.text,
        blocking: q.blocking,
        status: q.status,
        answer: q.answer,
      })),
    };
  }

  /**
   * SKL-01: ghim skill theo commit mới nhất của `skills/<tên>/` trên repo skills. GitHub lỗi → 502
   * (runner fail, task retry); repo chưa có skill hoặc SKILL.md sai → chạy không skill, kèm ghi chú.
   */
  private async pinSkill(name: string): Promise<{ pin: SkillPin | null; notes: string[] }> {
    if (!this.skills) return { pin: null, notes: [] };
    let resolved: Awaited<ReturnType<SkillsSource['resolve']>>;
    try {
      resolved = await this.skills.resolve(name);
    } catch (e) {
      throw new BadGatewayException(`Không ghim được skill ${name}: ${(e as Error).message}`);
    }
    if (!resolved) {
      return { pin: null, notes: [`Repo skills chưa có skill ${name}, chạy theo mô tả task`] };
    }
    const m = parseSkillManifest(resolved.skillMd, name);
    if (!m.ok) {
      return {
        pin: null,
        notes: [`Skill ${name} (${resolved.sha.slice(0, 7)}) không hợp lệ: ${m.error}`],
      };
    }
    return { pin: { name, version: m.manifest.version, sha: resolved.sha }, notes: [] };
  }

  /** Runner đẩy log theo lô; gửi lại cùng seq thì bỏ qua. Trả cờ huỷ làm đường dự phòng (4a). */
  async append(
    runId: string,
    events: RunEvent[],
  ): Promise<{ accepted: number; cancelRequested: boolean }> {
    const run = await this.openRun(runId);
    RunsService.assertOpen(run);
    // Log là dữ liệu vận hành của runner, không phải hành động nghiệp vụ: không ghi audit mỗi lô.
    markAudited();
    const existing = new Set(
      (
        await this.db().runEvent.findMany({
          where: { runId, seq: { in: events.map((e) => e.seq) } },
          select: { seq: true },
        })
      ).map((e) => e.seq),
    );
    const fresh = events.filter((e) => !existing.has(e.seq));
    const { count } = await this.db().runEvent.createMany({
      data: fresh.map((e) => ({
        runId,
        seq: e.seq,
        at: new Date(e.at),
        kind: e.kind,
        text: e.text,
      })),
      skipDuplicates: true,
    });
    for (const event of fresh) {
      await this.publish(this.channels.events(runId), {
        type: 'event',
        event,
      } satisfies LiveMessage);
    }
    return { accepted: count, cancelRequested: run.cancelRequestedAt !== null };
  }

  async events(runId: string, after: number | null): Promise<RunEvent[]> {
    await this.openRun(runId);
    const rows = await this.db().runEvent.findMany({
      where: { runId, ...(after !== null ? { seq: { gt: after } } : {}) },
      orderBy: { seq: 'asc' },
      take: 5000,
    });
    return rows.map((r) => ({
      seq: r.seq,
      at: r.at.toISOString(),
      kind: r.kind as RunEvent['kind'],
      text: r.text,
    }));
  }

  async get(runId: string): Promise<RunDto> {
    const r = await this.openRun(runId);
    return {
      id: r.id,
      taskId: r.taskId,
      model: r.model,
      gitBranch: r.gitBranch,
      startedAt: r.startedAt.toISOString(),
      endedAt: r.endedAt?.toISOString() ?? null,
      exitStatus: r.exitStatus,
      tokensIn: r.tokensIn,
      tokensOut: r.tokensOut,
      costUsd: r.costUsd.toString(),
      cancelRequested: r.cancelRequestedAt !== null,
    };
  }

  /** PM huỷ run: ghi cờ, phát lệnh cho runner qua Redis. Lặp lại vẫn được (phát lại lệnh). */
  async cancel(runId: string, actor: Principal): Promise<RunDto> {
    const run = await this.openRun(runId);
    RunsService.assertOpen(run);
    await this.db().$transaction(async (tx) => {
      if (!run.cancelRequestedAt) {
        await tx.agentRun.update({ where: { id: runId }, data: { cancelRequestedAt: new Date() } });
      }
      await writeAudit(tx, actor, 'run.cancel', 'agent_run', runId, { taskId: run.taskId });
    });
    await this.publish(this.channels.cancel, { runId, taskId: run.taskId });
    return this.get(runId);
  }

  /** Runner đóng run: kết quả, token, chi phí. Báo cho người đang xem SSE. */
  async finish(runId: string, body: RunFinish, actor: Principal): Promise<RunDto> {
    const run = await this.openRun(runId);
    RunsService.assertOpen(run);
    await this.db().$transaction(async (tx) => {
      await tx.agentRun.update({
        where: { id: runId },
        data: {
          endedAt: new Date(),
          exitStatus: body.exitStatus,
          tokensIn: body.tokensIn,
          tokensOut: body.tokensOut,
          ...(body.costUsd !== null ? { costUsd: body.costUsd } : {}),
        },
      });
      await writeAudit(tx, actor, 'run.finish', 'agent_run', runId, {
        taskId: run.taskId,
        ...body,
      });
    });
    await this.publish(this.channels.events(runId), {
      type: 'end',
      exitStatus: body.exitStatus,
    } satisfies LiveMessage);
    return this.get(runId);
  }

  /**
   * SSE: phát lại log sau `after`, rồi log mới từ Redis, kết thúc khi run đóng.
   * Đăng ký Redis trước khi đọc DB để không lỡ event giữa hai bước.
   */
  async stream(
    runId: string,
    after: number | null,
  ): Promise<(send: (f: SseFrame) => void, end: () => void) => () => void> {
    if (!this.sub) throw new ServiceUnavailableException('Chưa cấu hình REDIS_URL');
    await this.openRun(runId);
    const channel = this.channels.events(runId);
    return (send, end) => {
      let last = after ?? -1;
      let replayed = false;
      let closed = false;
      const pending: LiveMessage[] = [];
      const stop = () => {
        if (closed) return;
        closed = true;
        this.live.off(channel, onMessage);
        clearInterval(ping);
      };
      const deliver = (m: LiveMessage) => {
        if (closed) return;
        if (m.type === 'end') {
          send({ event: 'end', data: { exitStatus: m.exitStatus } });
          stop();
          end();
        } else if (m.event.seq > last) {
          last = m.event.seq;
          send({ id: String(m.event.seq), data: m.event });
        }
      };
      const onMessage = (raw: string) => {
        const m = JSON.parse(raw) as LiveMessage;
        if (replayed) deliver(m);
        else pending.push(m);
      };
      this.live.on(channel, onMessage);
      const ping = setInterval(() => send({ event: 'ping', data: {} }), PING_MS);
      ping.unref();

      void (async () => {
        for (const e of await this.events(runId, after)) deliver({ type: 'event', event: e });
        const run = await this.openRun(runId);
        replayed = true;
        if (run.endedAt) {
          deliver({ type: 'end', exitStatus: run.exitStatus ?? 'failed' });
          return;
        }
        for (const m of pending.splice(0)) deliver(m);
      })().catch((e: unknown) => {
        this.logger.warn(`stream ${runId}: ${(e as Error).message}`);
        stop();
        end();
      });
      return stop;
    };
  }
}
