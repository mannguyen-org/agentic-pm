import { AGENT_PROFILE_DEFAULTS } from '@agentic-pm/shared';
import type { PrismaClient } from '../generated/prisma/client.js';

export interface SeedResult {
  agentProfiles: number;
}

/**
 * Seed idempotent (DB-01): tạo agent profile mặc định nếu chưa có.
 * Không ghi đè profile đã có, vì PM có thể đã chỉnh model/ngân sách trong Settings.
 * Mẫu phase/gate nằm trong code (packages/shared/src/lifecycle.ts), không cần bảng riêng.
 */
export async function seed(db: PrismaClient): Promise<SeedResult> {
  for (const a of AGENT_PROFILE_DEFAULTS) {
    await db.agentProfile.upsert({
      where: { role: a.role },
      update: {},
      create: {
        role: a.role,
        name: a.name,
        model: a.model,
        allowedTools: [...a.allowedTools],
        maxTurns: a.maxTurns,
        budgetTokens: a.budgetTokens,
      },
    });
  }
  return { agentProfiles: await db.agentProfile.count() };
}
