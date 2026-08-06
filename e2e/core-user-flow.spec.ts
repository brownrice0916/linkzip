import { expect, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

test('signup, login, profile save, and bank-transfer order complete as one isolated flow', async ({ page }) => {
  const email = `e2e-${Date.now()}@linkzip.test`;
  const password = 'E2E-password-1234';

  await page.goto('/signup');
  await page.getByLabel('초대코드', { exact: true }).fill('E2-E2E2E-E2E2E');
  await page.getByRole('button', { name: '초대코드 확인' }).click();
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel(/비밀번호/).fill(password);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: '가입하기' }).click();
  await page.getByLabel('이메일 인증코드').fill('123456');
  await page.getByRole('button', { name: '인증하고 가입 완료' }).click();
  await expect(page).toHaveURL(/\/admin(?:\/|$)/);

  await page.goto('/admin/header');
  const username = await page.locator('input[name="username"]').inputValue();
  await expect(username).toMatch(/^e2e-/);

  await page.evaluate(() => {
    localStorage.removeItem('linkzip:e2e:session');
    window.dispatchEvent(new Event('linkzip:e2e:auth-change'));
  });
  await page.goto('/login');
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill(password);
  await page.getByRole('button', { name: '이메일로 로그인' }).click();
  await expect(page).toHaveURL(/\/admin(?:\/|$)/);

  await page.goto('/admin/header');
  await page.locator('input[name="name"]').fill('저장된 E2E 프로필');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.getByRole('button', { name: /저장 완료/ })).toBeVisible();

  await page.goto(`/${username}`);
  await expect(page.getByRole('heading', { name: '저장된 E2E 프로필' })).toBeVisible();
  await page.getByRole('button', { name: /E2E 디지털 상품/ }).click();
  await page.getByRole('button', { name: '1,200원 구매하기' }).click();

  await page.getByLabel(/받는 분/).fill('E2E 구매자');
  await page.getByLabel(/휴대폰 번호/).fill('01012345678');
  await page.getByLabel(/이메일/).fill('buyer@linkzip.test');
  await page.locator('input[type="checkbox"].sr-only').check({ force: true });
  await page.getByRole('button', { name: '1,200원 입금 안내 받기' }).click();

  await expect(page.getByText('LZ-E2E-0001')).toBeVisible();
  await expect(page.getByText('테스트은행')).toBeVisible();
});
