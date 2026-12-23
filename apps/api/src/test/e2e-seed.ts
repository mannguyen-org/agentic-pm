/**
 * QA-01: chuẩn bị DB cho E2E full stack. Reset schema, seed agent profile, tạo tài khoản PM
 * (cùng hàm upsertPmUser của CLI pm:setup) với khoá TOTP cố định chỉ dùng cho test, và một
 * service token role runner cho runner giả. Token in ra stdout ở dòng cuối (RUNNER_TOKEN=…)
 * để script stack đọc; không phải secret thật (DB test, xoá mỗi lần chạy).
 *
 * Biến môi trường: DATABASE_URL, AUTH_ENCRYPTION_KEY, E2E_PM_EMAIL, E2E_PM_PASSWORD, E2E_TOTP_SECRET.
 */
import { newServiceToken } from '../auth/crypto.js';
import { upsertPmUser } from '../auth/pm-user.js';
import { createPrismaClient } from '../db/prisma.js';
import { resetDatabase } from '../db/reset.js';
import { seed } from '../db/seed.js';

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Thiếu biến ${name}`);
  return v;
}

async function main(): Promise<void> {
  const url = need('DATABASE_URL');
  await resetDatabase(url);
  const db = createPrismaClient(url);
  try {
    await seed(db);
    await upsertPmUser(
      db,
      {
        email: need('E2E_PM_EMAIL'),
        password: need('E2E_PM_PASSWORD'),
        totpSecret: need('E2E_TOTP_SECRET'),
      },
      need('AUTH_ENCRYPTION_KEY'),
    );
    const { token, hash } = newServiceToken();
    await db.serviceToken.create({
      data: { name: 'e2e-fake-runner', role: 'runner', tokenHash: hash },
    });
    console.log(`RUNNER_TOKEN=${token}`);
  } finally {
    await db.$disconnect();
  }
}

/* c8 ignore start -- điểm vào tiến trình */
main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
/* c8 ignore stop */
