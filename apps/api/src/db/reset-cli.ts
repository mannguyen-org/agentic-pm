/** `pnpm --filter @agentic-pm/api db:reset`: reset DB local/test rồi seed lại. */
import { createPrismaClient } from './prisma.js';
import { resetDatabase } from './reset.js';
import { seed } from './seed.js';

async function main(): Promise<void> {
  const url = process.env['DATABASE_URL'] ?? '';
  await resetDatabase(url);
  const db = createPrismaClient(url);
  try {
    const result = await seed(db);
    console.log(`Reset xong, seed ${result.agentProfiles} agent profile`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
