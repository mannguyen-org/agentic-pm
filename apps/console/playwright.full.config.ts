import { defineConfig, devices } from '@playwright/test';

/**
 * QA-01: E2E full stack. API thật + Postgres + Redis + Garage, GitHub giả, runner giả (không tốn
 * token). Chạy: `pnpm test:e2e:full` ở thư mục gốc (dựng hạ tầng, build, rồi chạy file này).
 * Tài khoản PM chỉ tồn tại trong DB test, khoá TOTP cố định để test tự sinh mã 6 số.
 */
const CONSOLE_PORT = Number(process.env['E2E_CONSOLE_PORT'] ?? 3101);
export const E2E_PM = {
  email: 'pm-e2e@agentic-pm.test',
  password: 'e2e-mat-khau-chi-de-test',
  totpSecret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
};

export default defineConfig({
  testDir: './e2e-full',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env['CI'],
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: process.env['CI'] ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://localhost:${CONSOLE_PORT}`,
    trace: 'off',
    launchOptions: process.env['PW_CHROMIUM_PATH']
      ? { executablePath: process.env['PW_CHROMIUM_PATH'] }
      : {},
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: {
    command: 'bash ../../infra/e2e/stack.sh',
    url: `http://localhost:${CONSOLE_PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      E2E_PM_EMAIL: E2E_PM.email,
      E2E_PM_PASSWORD: E2E_PM.password,
      E2E_TOTP_SECRET: E2E_PM.totpSecret,
    },
  },
});
