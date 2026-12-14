import type { GuardContext } from '@agentic-pm/shared';
import type { Prisma } from '../generated/prisma/client.js';

type Tx = Pick<Prisma.TransactionClient, 'project' | 'agentRun'>;

/** Ngân sách token của dự án và lượng đã dùng (API-04, lựa chọn 4a). */
export async function projectBudget(tx: Tx, projectId: string): Promise<GuardContext['budget']> {
  const project = await tx.project.findUniqueOrThrow({ where: { id: projectId } });
  const agg = await tx.agentRun.aggregate({
    where: { task: { phase: { projectId } } },
    _sum: { tokensIn: true, tokensOut: true },
  });
  return {
    limit: project.tokenBudget,
    used: (agg._sum.tokensIn ?? 0) + (agg._sum.tokensOut ?? 0),
  };
}
