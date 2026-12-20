import { expect, test, type Page } from '@playwright/test';
import { DASHBOARD, PM, mockApi } from './mock-api';

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(PM.email);
  await page.getByLabel('Mật khẩu').fill(PM.password);
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await page.getByLabel(/Mã 6 số/).fill(PM.totp);
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page).toHaveURL(/\/$/);
}

test('Dashboard hiện đúng số liệu GET /dashboard', async ({ page }) => {
  await mockApi(page);
  await login(page);

  const kpis = page.getByRole('region', { name: 'Chỉ số hôm nay' });
  await expect(kpis.getByRole('link', { name: /Dự án đang chạy\s*3/ })).toBeVisible();
  await expect(kpis.getByRole('link', { name: /Đang chờ anh duyệt\s*4/ })).toBeVisible();
  await expect(kpis.getByRole('link', { name: /Agent runs hôm nay\s*23/ })).toBeVisible();
  await expect(kpis.getByRole('link', { name: /Chi phí hôm nay\s*\$12\.4/ })).toBeVisible();

  const projects = page.getByRole('region', { name: 'Dự án' });
  for (const p of DASHBOARD.projects) {
    await expect(projects.getByText(p.code).filter({ visible: true })).toBeVisible();
  }
  await expect(projects.getByText('58%').filter({ visible: true })).toBeVisible();
  await expect(projects.getByText('đợi khách').filter({ visible: true })).toBeVisible();

  const inbox = page.getByRole('region', { name: 'Review Inbox' });
  await expect(inbox.getByRole('link', { name: 'Xem tất cả 4' })).toBeVisible();
  await expect(inbox.getByText('CRM-ACME · #42 Quản lý lead')).toBeVisible();

  const schedule = page.getByRole('region', { name: 'Lịch hôm nay' });
  await expect(schedule.getByText('daily-run · 18 run')).toBeVisible();
  await expect(schedule.getByText('đang chạy')).toBeVisible();
});

test('Run now giao task, báo số task và tải lại số liệu', async ({ page }) => {
  const api = await mockApi(page);
  await login(page);
  await expect(page.getByRole('region', { name: 'Chỉ số hôm nay' })).toBeVisible();
  const before = api.dashboardCalls;

  await page.getByRole('button', { name: /Run now/ }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Đã giao 2 task' })).toBeVisible();
  expect(api.dispatchCalls).toBe(1);
  await expect.poll(() => api.dashboardCalls).toBeGreaterThan(before);
});

test('Run now khi chưa có Redis: báo lỗi rõ ràng', async ({ page }) => {
  const api = await mockApi(page);
  api.dispatchStatus = 503;
  await login(page);
  await page.getByRole('button', { name: /Run now/ }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'REDIS_URL' })).toBeVisible();
});
