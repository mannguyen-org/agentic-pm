import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Principal } from '../auth/policy.js';
import { writeAudit } from '../common/audit.js';
import { ProjectsService } from '../projects/projects.service.js';
import { nextQuestionStatus, type QuestionAction } from './question-state.js';

const ACTION_ERROR: Record<QuestionAction, string> = {
  edit: 'Câu hỏi đã được trả lời, không sửa được',
  send: 'Chỉ gửi được câu hỏi đang mở',
  answer: 'Không trả lời được câu hỏi này',
};

@Injectable()
export class QuestionsService {
  constructor(private readonly projects: ProjectsService) {}

  private db() {
    return this.projects.db();
  }

  async list(
    projectId: string,
    filter: { status?: 'open' | 'sent' | 'answered'; blocking?: boolean },
  ) {
    await this.projects.assertExists(projectId);
    return this.db().question.findMany({
      where: {
        projectId,
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.blocking !== undefined ? { blocking: filter.blocking } : {}),
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async create(
    projectId: string,
    input: { text: string; blocking?: boolean | undefined },
    actor: Principal,
  ) {
    await this.projects.assertExists(projectId);
    return this.db().$transaction(async (tx) => {
      const q = await tx.question.create({
        data: { projectId, text: input.text, blocking: input.blocking ?? false },
      });
      await writeAudit(tx, actor, 'question.create', 'question', q.id, {
        projectId,
        blocking: q.blocking,
      });
      return q;
    });
  }

  private async find(projectId: string, id: string) {
    const q = await this.db().question.findFirst({ where: { id, projectId } });
    if (!q) throw new NotFoundException('Không tìm thấy câu hỏi trong dự án này');
    return q;
  }

  /** Áp một hành động theo luật trạng thái; cập nhật có điều kiện status để chống ghi đè đồng thời. */
  private async apply(
    projectId: string,
    id: string,
    action: QuestionAction,
    data: { text?: string; blocking?: boolean; answer?: string },
    actor: Principal,
  ) {
    const q = await this.find(projectId, id);
    const next = nextQuestionStatus(q.status, action);
    if (!next) throw new ConflictException(ACTION_ERROR[action]);
    return this.db().$transaction(async (tx) => {
      const res = await tx.question.updateMany({
        where: { id, status: q.status },
        data: {
          ...data,
          status: next,
          ...(action === 'answer' ? { answeredAt: new Date() } : {}),
        },
      });
      if (res.count === 0)
        throw new ConflictException('Câu hỏi vừa bị thay đổi, tải lại rồi thử lại');
      await writeAudit(tx, actor, `question.${action}`, 'question', id, {
        projectId,
        from: q.status,
        to: next,
        ...(data.blocking !== undefined ? { blocking: data.blocking } : {}),
      });
      return tx.question.findUniqueOrThrow({ where: { id } });
    });
  }

  update(
    projectId: string,
    id: string,
    input: { text?: string | undefined; blocking?: boolean | undefined },
    actor: Principal,
  ) {
    const data: { text?: string; blocking?: boolean } = {};
    if (input.text !== undefined) data.text = input.text;
    if (input.blocking !== undefined) data.blocking = input.blocking;
    return this.apply(projectId, id, 'edit', data, actor);
  }

  send(projectId: string, id: string, actor: Principal) {
    return this.apply(projectId, id, 'send', {}, actor);
  }

  answer(projectId: string, id: string, answer: string, actor: Principal) {
    return this.apply(projectId, id, 'answer', { answer }, actor);
  }
}
