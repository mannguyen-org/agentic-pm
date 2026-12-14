import { Injectable, NotFoundException } from '@nestjs/common';
import { buildFeedbackMarkdown, type ReviewAnchor } from '@agentic-pm/shared';
import type { Prisma } from '../generated/prisma/client.js';
import { ProjectsService } from '../projects/projects.service.js';

const REVIEW_INCLUDE = {
  comments: {
    orderBy: { createdAt: 'asc' },
    include: { artifact: { select: { pathOrUri: true, version: true } } },
  },
} as const satisfies Prisma.ReviewInclude;
type ReviewRow = Prisma.ReviewGetPayload<{ include: typeof REVIEW_INCLUDE }>;

const toDto = (r: ReviewRow) => ({
  id: r.id,
  decision: r.decision,
  reviewer: r.reviewer,
  feedback: r.feedback,
  decidedAt: r.decidedAt,
  comments: r.comments.map((c) => ({
    id: c.id,
    artifactId: c.artifactId,
    artifact: c.artifact ? { path: c.artifact.pathOrUri, version: c.artifact.version } : null,
    anchor: c.anchor as ReviewAnchor | null,
    body: c.body,
  })),
});

/** API-06: Review Inbox, lịch sử review, gói feedback cho lần chạy lại. */
@Injectable()
export class ReviewsService {
  constructor(private readonly projects: ProjectsService) {}

  private db() {
    return this.projects.db();
  }

  /** Task chờ duyệt (ưu tiên rồi chờ lâu nhất) và gate chờ duyệt của mọi dự án. */
  async inbox() {
    const tasks = await this.db().task.findMany({
      where: { status: 'awaiting_review' },
      include: { phase: { include: { project: { select: { id: true, code: true } } } } },
      orderBy: [{ priority: 'asc' }, { updatedAt: 'asc' }, { id: 'asc' }],
    });
    const gates = await this.db().gate.findMany({
      where: { status: 'open', phase: { status: 'awaiting_gate' } },
      include: { phase: { include: { project: { select: { id: true, code: true } } } } },
      orderBy: { createdAt: 'asc' },
    });
    return {
      tasks: tasks.map((t) => ({
        id: t.id,
        title: t.title,
        projectId: t.phase.project.id,
        projectCode: t.phase.project.code,
        phase: t.phase.code,
        agentRole: t.agentRole,
        skill: t.skill,
        priority: t.priority,
        attempt: t.attempt,
        waitingSince: t.updatedAt,
      })),
      gates: gates.map((g) => ({
        id: g.id,
        code: g.code,
        projectId: g.phase.project.id,
        projectCode: g.phase.project.code,
        phase: g.phase.code,
      })),
    };
  }

  async history(taskId: string) {
    await this.assertTask(taskId);
    const rows = await this.db().review.findMany({
      where: { taskId },
      include: REVIEW_INCLUDE,
      orderBy: { decidedAt: 'desc' },
    });
    return rows.map(toDto);
  }

  /** Feedback cho lớp 5 của context agent: mọi vòng request changes (2a). */
  async feedback(taskId: string) {
    const task = await this.assertTask(taskId);
    const rows = await this.db().review.findMany({
      where: { taskId, decision: 'changes' },
      include: REVIEW_INCLUDE,
      orderBy: { decidedAt: 'desc' },
    });
    const reviews = rows.map(toDto);
    const markdown = buildFeedbackMarkdown(
      task.title,
      reviews.map((r) => ({
        reviewer: r.reviewer,
        decidedAt: r.decidedAt,
        feedback: r.feedback,
        comments: r.comments,
      })),
    );
    return { markdown, reviews };
  }

  private async assertTask(id: string) {
    const task = await this.db().task.findUnique({ where: { id } });
    if (!task) throw new NotFoundException('Không tìm thấy task');
    return task;
  }
}
