import { defineConfig } from 'vitest/config';
import { sharedTestConfig } from '../../vitest.shared.mjs';

// Các file test dùng chung một DB (reset schema) → chạy tuần tự để không giẫm lên nhau.
export default defineConfig({
  ...sharedTestConfig,
  test: { ...sharedTestConfig.test, fileParallelism: false },
});
