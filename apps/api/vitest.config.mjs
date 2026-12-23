import { defineConfig } from 'vitest/config';
import { sharedTestConfig } from '../../vitest.shared.mjs';

const FULL_EXCEPT_BRANCHES = { statements: 100, functions: 100, lines: 100 };

// Các file test dùng chung một DB (reset schema) → chạy tuần tự để không giẫm lên nhau.
export default defineConfig({
  ...sharedTestConfig,
  test: {
    ...sharedTestConfig.test,
    fileParallelism: false,
    coverage: {
      ...sharedTestConfig.test.coverage,
      // DoD API-04/05/06/07, RUN-01: workflow engine phủ 100% (cần DATABASE_URL để chạy e2e). Không đặt
      // branches vì decorator metadata do tsc sinh ra có nhánh không chạm tới được; luật
      // chuyển trạng thái (packages/shared/src/task-machine.ts) đã ép 100% cả branches.
      thresholds: process.env['DATABASE_URL']
        ? {
            'src/tasks/**': FULL_EXCEPT_BRANCHES,
            'src/gates/**': FULL_EXCEPT_BRANCHES,
            'src/workflow/**': FULL_EXCEPT_BRANCHES,
            'src/reviews/**': FULL_EXCEPT_BRANCHES,
            'src/audit/**': FULL_EXCEPT_BRANCHES,
            'src/queue/**': FULL_EXCEPT_BRANCHES,
            'src/github/**': FULL_EXCEPT_BRANCHES,
            'src/runs/**': FULL_EXCEPT_BRANCHES,
            'src/metrics/**': FULL_EXCEPT_BRANCHES,
            'src/common/audit.ts': FULL_EXCEPT_BRANCHES,
          }
        : {},
    },
  },
});
