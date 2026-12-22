import { expect, test, type Page } from '@playwright/test';
import { PM, mockApi } from './mock-api';

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(PM.email);
  await page.getByLabel('Mật khẩu').fill(PM.password);
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await page.getByLabel(/Mã 6 số/).fill(PM.totp);
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page).toHaveURL(/\/$/);
}

const inboxList = (page: Page) => page.getByRole('list', { name: 'Việc chờ duyệt' }).first();

test('DoD: duyệt 1 task trong 2 click từ Inbox, rồi sang việc kế tiếp', async ({ page }) => {
  const api = await mockApi(page);
  await login(page);
  await page.goto('/inbox');
  await expect(page.getByRole('heading', { name: 'Review Inbox' })).toBeVisible();
  // Gate trong Inbox dẫn tới trang dự án để approve gate.
  await expect(inboxList(page).getByRole('link', { name: /G3/ })).toHaveAttribute(
    'href',
    '/projects/p1',
  );

  let clicks = 0;
  await inboxList(page)
    .getByRole('link', { name: /Viết PRD/ })
    .click();
  clicks += 1;
  await expect(page.getByRole('heading', { name: 'Viết PRD' })).toBeVisible();
  // Thông tin để quyết định: nội dung artifact, checklist, tóm tắt, chi phí.
  await expect(page.getByRole('heading', { name: 'PRD', exact: true })).toBeVisible();
  await expect(page.getByText('Đã viết PRD và 12 user story')).toBeVisible();
  await expect(page.getByText('$3.1 · 31 phút')).toBeVisible();
  await expect(page.getByText('182k vào · 46k ra')).toBeVisible();
  await page.getByRole('button', { name: 'Duyệt & tiếp tục' }).click();
  clicks += 1;

  await expect(page).toHaveURL(/\/inbox\/t2$/);
  await expect(page.getByText('Đã duyệt. Đây là việc tiếp theo.')).toBeVisible();
  expect(clicks).toBeLessThanOrEqual(3);
  expect(api.review.decisions).toEqual([{ id: 't1', kind: 'approve', body: {} }]);
});

test('Yêu cầu sửa kèm comment theo dòng; Diff đọc từ PR', async ({ page }) => {
  const api = await mockApi(page);
  await login(page);
  await page.goto('/inbox/t1');
  await expect(page.getByRole('heading', { name: 'PRD', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Comment dòng 5–6' }).click();
  await page.getByLabel('Comment cho dòng 5–6').fill('Thêm bước chuyển lead thành khách');
  await page.getByRole('button', { name: 'Thêm comment' }).click();
  await expect(page.getByRole('button', { name: 'Bỏ comment dòng 5–6' })).toBeVisible();

  await page.getByRole('tab', { name: 'Diff' }).click();
  await expect(page.getByRole('link', { name: 'Mở PR trên GitHub' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Diff docs/prd.md' })).toContainText(
    'Mục tiêu: quản lý lead.',
  );

  await page.getByRole('button', { name: 'Yêu cầu sửa' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Gửi kèm 1 comment theo dòng');
  await dialog.getByRole('button', { name: 'Gửi yêu cầu sửa' }).click();

  await expect(page).toHaveURL(/\/inbox\/t2$/);
  expect(api.review.decisions).toEqual([
    {
      id: 't1',
      kind: 'request-changes',
      body: {
        comments: [
          {
            artifactId: 'a1',
            anchor: { from: 5, to: 6, quote: '- Tạo lead\n- Gán người phụ trách' },
            body: 'Thêm bước chuyển lead thành khách',
          },
        ],
      },
    },
  ]);
});

test('Từ chối bắt buộc có lý do; 409 báo task không còn chờ duyệt', async ({ page }) => {
  const api = await mockApi(page);
  await login(page);
  await page.goto('/inbox/t2');
  await expect(page.getByRole('heading', { name: 'Thiết kế kiến trúc' })).toBeVisible();

  await page.getByRole('button', { name: 'Từ chối' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Từ chối' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Cần ghi lý do từ chối');
  expect(api.review.decisions).toEqual([]);

  api.review.conflictOnce = true;
  await dialog.getByLabel('Lý do từ chối (bắt buộc)').fill('Sai hướng, cần dùng event sourcing');
  await dialog.getByRole('button', { name: 'Từ chối' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Task không còn chờ duyệt');
  await dialog.getByRole('button', { name: 'Huỷ' }).click();
  await expect(page.getByText('không chờ duyệt', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Duyệt & tiếp tục' })).toHaveCount(0);
});

test('Tick mục tay của checklist gate ngay trên màn duyệt', async ({ page }) => {
  const api = await mockApi(page);
  await login(page);
  await page.goto('/inbox/t1');
  const scope = page.getByRole('checkbox', { name: /PM đồng ý phạm vi/ });
  await expect(page.getByRole('checkbox', { name: /Story đủ Gherkin/ })).toBeDisabled();
  await scope.check();
  await expect(scope).toBeChecked();
  await expect.poll(() => api.review.decisions.map((d) => d.kind)).toEqual(['tick:scope:true']);
});
