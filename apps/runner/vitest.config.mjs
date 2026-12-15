import { defineConfig } from 'vitest/config';
import { sharedTestConfig } from '../../vitest.shared.mjs';

/** RUN-02: logic của runner phủ 100% (main.ts, smoke.ts là điểm vào, loại khỏi coverage). */
const FULL = { statements: 100, branches: 100, functions: 100, lines: 100 };

export default defineConfig({
  test: {
    ...sharedTestConfig.test,
    coverage: {
      ...sharedTestConfig.test.coverage,
      thresholds: process.env.REDIS_URL ? { 'src/**/*.ts': { ...FULL, branches: 90 } } : {},
    },
  },
});
