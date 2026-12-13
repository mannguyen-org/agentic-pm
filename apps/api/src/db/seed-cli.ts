/**
 * Chạy seed: dev `pnpm --filter @agentic-pm/api db:seed`,
 * production `node dist/db/seed-cli.js` trong container pm-api.
 */
import { createPrismaClient } from './prisma.js';
import { seed } from './seed.js';

async function main(): Promise<void> {
  const url = process.env['DATABASE_URL'];
  if (!url) throw new Error('Thiếu DATABASE_URL');
  const db = createPrismaClient(url);
  try {
    const result = await seed(db);
    console.log(`Seed xong: ${result.agentProfiles} agent profile`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
