import { BadRequestException } from '@nestjs/common';
import type { Principal } from '../auth/policy.js';
import { actorOf, writeAudit } from '../common/audit.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { ReviewInput } from '../tasks/dto.js';

type Tx = Prisma.TransactionClient;
export type ReviewEvent = 'approve' | 'request_changes' | 'reject';

const DECISION = { approve: 'approve', request_changes: 'changes', reject: 'reject' } as const;

/** Kiểm nội dung review trước khi đổi trạng thái: feedback bắt buộc, artifact cùng dự án. */
export async function validateReview(
  tx: Tx,
  projectId: string,
  event: ReviewEvent,
  input: ReviewInput,
): Promise<void> {
  const comments = input.comments ?? [];
  if (event === 'request_changes' && !input.feedback && comments.length === 0) {
    throw new BadRequestException([
      'feedback: request changes cần feedback hoặc ít nhất một comment',
    ]);
  }
  if (event === 'reject' && !input.feedback) {
    throw new BadRequestException(['feedback: reject cần lý do']);
  }
  const ids = [...new Set(comments.flatMap((c) => (c.artifactId ? [c.artifactId] : [])))];
  if (ids.length === 0) return;
  const n = await tx.artifact.count({ where: { id: { in: ids }, projectId } });
  if (n !== ids.length) {
    throw new BadRequestException(['comments.artifactId: artifact phải thuộc dự án của task']);
  }
}

/** Ghi review + comment của PM cho task (cùng transaction với chuyển trạng thái). */
export async function recordTaskReview(
  tx: Tx,
  actor: Principal,
  taskId: string,
  event: ReviewEvent,
  input: ReviewInput,
): Promise<{ reviewId: string; comments: number }> {
  const comments = input.comments ?? [];
  const review = await tx.review.create({
    data: {
      taskId,
      decision: DECISION[event],
      reviewer: actorOf(actor),
      feedback: input.feedback ?? null,
      comments: {
        create: comments.map((c) => ({
          artifactId: c.artifactId ?? null,
          ...(c.anchor ? { anchor: c.anchor } : {}),
          body: c.body,
        })),
      },
    },
  });
  await writeAudit(tx, actor, 'task.review', 'task', taskId, {
    reviewId: review.id,
    decision: DECISION[event],
    comments: comments.length,
  });
  return { reviewId: review.id, comments: comments.length };
}
