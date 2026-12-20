import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildOpenApiDocument, createApp } from './app.js';
import { loadConfig } from './config/config.js';

/**
 * Xuất openapi.json cho Console (UI-01, orval) mà không cần DB, Redis hay secret thật.
 * Giá trị JWT_SECRET/AUTH_ENCRYPTION_KEY dưới đây chỉ để qua bước kiểm cấu hình,
 * app không mở cổng và không ký token nào.
 * Dùng: pnpm --filter @agentic-pm/api openapi:export <đường dẫn ra>
 */
async function main(): Promise<void> {
  const out = resolve(process.argv[2] ?? '../console/openapi.json');
  const config = loadConfig({
    JWT_SECRET: 'openapi-export-'.repeat(3),
    AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    LOG_LEVEL: 'silent',
    SOURCE_COMMIT: 'openapi',
  });
  const app = await createApp(config);
  const doc = buildOpenApiDocument(app);
  await app.close();
  doc.info.version = 'console';
  writeFileSync(out, JSON.stringify(doc, null, 2) + '\n');
  console.log(`openapi.json → ${out} (${Object.keys(doc.paths).length} path)`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
