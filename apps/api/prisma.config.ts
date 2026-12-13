import { defineConfig } from 'prisma/config';

// DATABASE_URL: local từ docker-compose.dev.yml, production từ biến môi trường của pm-api trên Coolify.
// `prisma generate` không cần kết nối DB nên cho phép thiếu biến này.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx src/db/seed-cli.ts',
  },
  datasource: {
    url: process.env['DATABASE_URL'] ?? '',
  },
});
