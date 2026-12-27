/** Cấu hình Vitest dùng chung cho mọi package (INF-03). */
export const sharedTestConfig = {
  test: {
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'json-summary', 'lcov'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/*.test.{ts,tsx}',
        'src/main.ts',
        'src/smoke.ts',
        'src/smoke-claude.ts',
        'src/verify-sandbox.ts',
        'src/design-cli.ts',
        'src/test/**',
        'src/app/**',
        'src/generated/**',
        'src/**/*-cli.ts',
      ],
    },
  },
};
