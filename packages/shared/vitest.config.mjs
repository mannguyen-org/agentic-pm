import { defineConfig } from 'vitest/config';
import { sharedTestConfig } from '../../vitest.shared.mjs';

/** DoD API-04: state machine của Task phải phủ 100%. */
const FULL = { statements: 100, branches: 100, functions: 100, lines: 100 };

export default defineConfig({
  test: {
    ...sharedTestConfig.test,
    coverage: {
      ...sharedTestConfig.test.coverage,
      thresholds: {
        'src/task-machine.ts': FULL,
        'src/pilot-metrics.ts': FULL,
        'src/gate-engine.ts': FULL,
        'src/phase-tasks.ts': FULL,
        'src/review-feedback.ts': FULL,
        'src/queue.ts': FULL,
        'src/runner.ts': FULL,
        'src/prompt.ts': FULL,
        'src/run-events.ts': FULL,
        'src/run-result.ts': FULL,
      },
    },
  },
});
