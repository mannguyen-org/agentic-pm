import { expect, test } from '@playwright/test';
import { PM, mockApi } from './mock-api';

test('chưa đăng nhập vào trang trong bị đưa về /login và giữ ?next', async ({ page }) => {
  await mockApi(page);
  await page.goto('/inbox');
  await expect(page).toHaveURL(/\/login\?next=%2Finbox$/);
});

test('đăng nhập 2 bước → Dashboard gọi /auth/me có type → reload giữ phiên → đăng xuất', async ({
  page,
}) => {
  const api = await mockApi(page);
  await page.goto('/login');

  await page.getByLabel('Email').fill(PM.email);
  await page.getByLabel('Mật khẩu').fill(PM.password);
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await page.getByLabel(/Mã 6 số/).fill(PM.totp);
  await page.getByRole('button', { name: 'Đăng nhập' }).click();

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Mẫn');
  expect(api.loginCalls).toBe(1);

  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Mẫn');
  expect(api.refreshCalls).toBeGreaterThan(0);

  const logout = page.getByRole('button', { name: 'Đăng xuất' }).filter({ visible: true });
  if (await logout.count()) {
    await logout.first().click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto('/');
    await expect(page).toHaveURL(/\/login/);
  }
});

test('sai mã: báo lỗi rõ ràng, không vào được', async ({ page }) => {
  await mockApi(page);
  await page.goto('/login?next=/runs');
  await page.getByLabel('Email').fill(PM.email);
  await page.getByLabel('Mật khẩu').fill(PM.password);
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await page.getByLabel(/Mã 6 số/).fill('000000');
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Sai 5' })).toContainText(
    'Sai 5 lần thì khoá 15 phút',
  );
  await expect(page).toHaveURL(/\/login/);
});

test('điều hướng: mục đang mở có aria-current', async ({ page }) => {
  await mockApi(page);
  await page.goto('/login?next=/projects');
  await page.getByLabel('Email').fill(PM.email);
  await page.getByLabel('Mật khẩu').fill(PM.password);
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await page.getByLabel(/Mã 6 số/).fill(PM.totp);
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(page.locator('a[aria-current="page"]:visible').first()).toHaveAttribute(
    'href',
    '/projects',
  );
});
