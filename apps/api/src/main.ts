import 'reflect-metadata';
import { createApp } from './app.js';
import { ConfigError, loadConfig } from './config/config.js';

async function bootstrap(): Promise<void> {
  const config = loadConfig(process.env);
  const app = await createApp(config);
  await app.listen(config.port);
}

bootstrap().catch((err: unknown) => {
  // Lỗi cấu hình: in danh sách biến sai (không có giá trị) rồi thoát để Coolify giữ bản cũ.
  console.error(err instanceof ConfigError ? err.message : err);
  process.exit(1);
});
