import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  buildReworkTask,
  decideGateAction,
  evaluateGate,
  GATE_CHECKLISTS,
  gateReadiness,
  PHASE_CODES,
  setManualItem,
  type GateAction,
  type GateChecklistEntry,
  type GateMetrics,
} from '@agentic-pm/shared';
import type { Principal } from '../auth/policy.js';
import { actorOf, writeAudit } from '../common/audit.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ProjectsService } from '../projects/projects.service.js';
import { emitEvent } from '../workflow/outbox.js';
import { generatePhaseTasks, insertTasks } from '../workflow/phase-tasks.js';
import { lockPhase } from '../workflow/phase-sync.js';
import type { MetricsInput } from './dto.js';

type Tx = Prisma.TransactionClient;

const GATE_INCLUDE = {
  phase: { select: { id: true, code: true, status: true, projectId: true } },
} as const satisfies Prisma.GateInclude;
type GateRow = Prisma.GateGetPayload<{ include: typeof GATE_INCLUDE }>;

const asChecklist = (v: Prisma.JsonValue) => v as unknown as GateChecklistEntry[];
const asMetrics = (v: Prisma.JsonValue) => v as GateMetrics;
const toJson = (v: object) => v as unknown as Prisma.InputJsonValue;

/** API-05: Phase & Gate engine. Luật nằm ở @agentic-pm/shared (gate-engine, phase-tasks). */
@Injectable()
export class GatesService {
  constructor(private readonly projects: ProjectsService) {}

  private db() {
    return this.projects.db();
  }

  async get(id: string) {
    const gate = await this.db().gate.findUnique({ where: { id }, include: GATE_INCLUDE });
    if (!gate) throw new NotFoundException('Không tìm thấy gate');
    const view = await this.evaluate(this.db(), gate);
    return {
      id: gate.id,
      code: gate.code,
      name: GATE_CHECKLISTS[gate.code].name,
      projectId: gate.phase.projectId,
      phase: gate.phase.code,
      phaseStatus: gate.phase.status,
      status: gate.status,
      checklist: view.checklist,
      metrics: asMetrics(gate.metrics),
      decidedAt: gate.decidedAt,
      readiness: view.readiness,
    };
  }

  /** PM tick / bỏ tick mục không đo được. */
  async setChecklistItem(id: string, key: string, checked: boolean, actor: Principal) {
    await this.db().$transaction(async (tx) => {
      const gate = await this.lock(tx, id);
      this.assertOpen(gate);
      const r = setManualItem(asChecklist(gate.checklist), key, checked);
      if (!r.ok) throw new BadRequestException([`key: ${r.reason}`]);
      await tx.gate.update({ where: { id }, data: { checklist: toJson(r.checklist) } });
      await writeAudit(tx, actor, 'gate.checklist', 'gate', id, { key, checked });
    });
    return this.get(id);
  }

  /** Runner/scheduler gửi số liệu đo được; mục auto tick lại theo số liệu. */
  async recordMetrics(id: string, input: MetricsInput, actor: Principal) {
    await this.db().$transaction(async (tx) => {
      const gate = await this.lock(tx, id);
      this.assertOpen(gate);
      const metrics = { ...asMetrics(gate.metrics), ...input };
      const checklist = evaluateGate(asChecklist(gate.checklist), metrics);
      await tx.gate.update({
        where: { id },
        data: { metrics: toJson(metrics), checklist: toJson(checklist) },
      });
      await writeAudit(tx, actor, 'gate.metrics', 'gate', id, { ...input });
    });
    return this.get(id);
  }

  /** Approve gate: khoá phase hiện tại, mở phase sau và sinh task theo template. */
  async approve(id: string, feedback: string | undefined, actor: Principal) {
    await this.db().$transaction(async (tx) => {
      const gate = await this.lock(tx, id);
      const { checklist, readiness } = await this.evaluate(tx, gate);
      if (!readiness.ready) {
        throw new ConflictException({
          message: 'Gate chưa đủ điều kiện approve',
          details: readiness.blockers,
        });
      }
      const now = new Date();
      const { projectId } = gate.phase;
      await tx.gate.update({
        where: { id },
        data: { status: 'approved', decidedAt: now, checklist: toJson(checklist) },
      });
      await tx.phase.update({
        where: { id: gate.phase.id },
        data: { status: 'approved', approvedAt: now },
      });
      const nextCode = PHASE_CODES[PHASE_CODES.indexOf(gate.phase.code) + 1] ?? gate.phase.code;
      const next = await tx.phase.update({
        where: { projectId_code: { projectId, code: nextCode } },
        data: { status: 'active', startedAt: now },
      });
      await tx.project.update({ where: { id: projectId }, data: { currentPhase: nextCode } });
      await this.decide(tx, actor, gate, 'approve', feedback, { nextPhase: nextCode });
      await emitEvent(tx, actor, {
        type: 'phase.started',
        aggregateType: 'phase',
        aggregateId: next.id,
        projectId,
        payload: { phase: nextCode },
      });
      await generatePhaseTasks(tx, actor, { id: next.id, code: nextCode, projectId });
    });
    return this.get(id);
  }

  /** Request changes (3a): tạo task làm lại trong phase, phase quay lại active. */
  async requestChanges(id: string, feedback: string, taskIds: string[], actor: Principal) {
    await this.db().$transaction(async (tx) => {
      const gate = await this.lock(tx, id);
      this.assertAction(gate, 'request_changes');
      const tasks = await tx.task.findMany({
        where: { id: { in: taskIds }, phaseId: gate.phase.id },
        orderBy: { createdAt: 'asc' },
      });
      if (tasks.length !== taskIds.length) {
        throw new BadRequestException(['taskIds: task phải thuộc phase của gate này']);
      }
      if (tasks.some((t) => t.status !== 'approved' && t.status !== 'rejected')) {
        throw new ConflictException('Chỉ yêu cầu làm lại task đã approved hoặc rejected');
      }
      const { projectId } = gate.phase;
      if (gate.phase.status === 'awaiting_gate') {
        await tx.phase.update({ where: { id: gate.phase.id }, data: { status: 'active' } });
        await emitEvent(tx, actor, {
          type: 'phase.reopened',
          aggregateType: 'phase',
          aggregateId: gate.phase.id,
          projectId,
          payload: { phase: gate.phase.code, gate: gate.code },
        });
      }
      const reworks = tasks.map((t) =>
        buildReworkTask(
          {
            id: t.id,
            title: t.title,
            agentRole: t.agentRole,
            skill: t.skill,
            inputRefs: t.inputRefs as string[],
          },
          gate.code,
          feedback,
        ),
      );
      const created = await insertTasks(
        tx,
        actor,
        { id: gate.phase.id, code: gate.phase.code, projectId },
        reworks.map((r) => ({ ...r, dependsOn: [] })),
      );
      await this.decide(tx, actor, gate, 'request_changes', feedback, {
        taskIds,
        reworkTaskIds: created,
      });
    });
    return this.get(id);
  }

  /** Reject (4a): No-Go, dự án tạm dừng. */
  async reject(id: string, feedback: string, actor: Principal) {
    await this.db().$transaction(async (tx) => {
      const gate = await this.lock(tx, id);
      this.assertAction(gate, 'reject');
      await tx.gate.update({ where: { id }, data: { status: 'rejected', decidedAt: new Date() } });
      await tx.project.update({ where: { id: gate.phase.projectId }, data: { status: 'paused' } });
      await this.decide(tx, actor, gate, 'reject', feedback, { projectStatus: 'paused' });
    });
    return this.get(id);
  }

  /** Mở lại gate đã reject, dự án chạy tiếp. */
  async reopen(id: string, actor: Principal) {
    await this.db().$transaction(async (tx) => {
      const gate = await this.lock(tx, id);
      this.assertAction(gate, 'reopen');
      await tx.gate.update({ where: { id }, data: { status: 'open', decidedAt: null } });
      await tx.project.update({ where: { id: gate.phase.projectId }, data: { status: 'active' } });
      await this.decide(tx, actor, gate, 'reopen', undefined, { projectStatus: 'active' });
    });
    return this.get(id);
  }

  /** Đọc gate và khoá phase của nó tới hết transaction (các quyết định chạy tuần tự). */
  private async lock(tx: Tx, id: string): Promise<GateRow> {
    const found = await tx.gate.findUnique({ where: { id }, select: { phaseId: true } });
    if (!found) throw new NotFoundException('Không tìm thấy gate');
    await lockPhase(tx, found.phaseId);
    return tx.gate.findUniqueOrThrow({ where: { id }, include: GATE_INCLUDE });
  }

  private assertOpen(gate: GateRow): void {
    if (gate.status !== 'open') {
      throw new ConflictException(`Gate ${gate.code} đã ${gate.status}, không sửa được`);
    }
  }

  private assertAction(gate: GateRow, action: GateAction): void {
    const d = decideGateAction(gate.status, action);
    if (!d.ok) throw new ConflictException(d.reason);
  }

  /** Checklist tính lại theo số liệu (kèm số câu hỏi blocking đếm trực tiếp) và readiness. */
  private async evaluate(tx: Tx, gate: GateRow) {
    const openBlockingQuestions = await tx.question.count({
      where: { projectId: gate.phase.projectId, blocking: true, status: { not: 'answered' } },
    });
    const project = await tx.project.findUniqueOrThrow({ where: { id: gate.phase.projectId } });
    const checklist = evaluateGate(asChecklist(gate.checklist), {
      ...asMetrics(gate.metrics),
      openBlockingQuestions,
    });
    const readiness = gateReadiness({
      gateStatus: gate.status,
      phaseStatus: gate.phase.status,
      projectStatus: project.status,
      checklist,
    });
    return { checklist, readiness };
  }

  /** Ghi quyết định của PM: review (gate), domain event, audit. */
  private async decide(
    tx: Tx,
    actor: Principal,
    gate: GateRow,
    action: GateAction,
    feedback: string | undefined,
    extra: Prisma.InputJsonObject,
  ): Promise<void> {
    const decision = { approve: 'approve', request_changes: 'changes', reject: 'reject' } as const;
    if (action !== 'reopen') {
      await tx.review.create({
        data: {
          gateId: gate.id,
          decision: decision[action],
          reviewer: actorOf(actor),
          feedback: feedback ?? null,
        },
      });
    }
    const type = {
      approve: 'gate.approved',
      request_changes: 'gate.changes_requested',
      reject: 'gate.rejected',
      reopen: 'gate.reopened',
    }[action];
    const payload = {
      gate: gate.code,
      phase: gate.phase.code,
      feedback: feedback ?? null,
      ...extra,
    };
    await emitEvent(tx, actor, {
      type,
      aggregateType: 'gate',
      aggregateId: gate.id,
      projectId: gate.phase.projectId,
      payload,
    });
    const audit = {
      approve: 'gate.approve',
      request_changes: 'gate.request_changes',
      reject: 'gate.reject',
      reopen: 'gate.reopen',
    }[action];
    await writeAudit(tx, actor, audit, 'gate', gate.id, payload);
  }
}
