import { expect, test } from '@playwright/test';

test('login form has persistent labels and announces validation feedback', async ({ page }) => {
  await page.goto('/login');

  await expect(page.getByRole('heading', { name: '로그인' })).toBeVisible();
  await expect(page.getByLabel('이메일', { exact: true })).toBeVisible();
  await expect(page.getByLabel('비밀번호', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: '이메일로 로그인' }).click();
  await expect(page.getByRole('alert')).toContainText('이메일과 비밀번호를 입력해주세요');
  await expect(page.getByLabel('이메일', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('비밀번호', { exact: true })).toHaveAttribute('aria-invalid', 'true');
});

test('public signup form opens without an invite code', async ({ page }) => {
  await page.goto('/signup');

  await expect(page.getByRole('heading', { name: '회원가입' })).toBeVisible();
  await expect(page.getByLabel('초대코드', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('이메일', { exact: true })).toBeVisible();
  await expect(page.getByLabel(/비밀번호/)).toBeVisible();
  await expect(page.locator('[aria-label="회원가입 1단계"]')).toBeVisible();
  await expect(page.getByRole('button', { name: '로그인하기' })).toBeVisible();
});

test('SNS signup asks for provider-specific required consent before redirecting', async ({ page }) => {
  await page.goto('/signup');

  await page.getByRole('button', { name: '네이버로 가입' }).click();
  const dialog = page.getByRole('dialog', { name: '네이버로 가입하기' });
  const continueButton = dialog.getByRole('button', { name: '동의하고 네이버로 계속하기' });

  await expect(dialog).toBeVisible();
  await expect(continueButton).toBeDisabled();
  await dialog.getByRole('checkbox', { name: /이용약관/ }).check();
  await expect(continueButton).toBeDisabled();
  await dialog.getByRole('checkbox', { name: /개인정보 수집·이용/ }).check();
  await expect(continueButton).toBeEnabled();

  await dialog.getByRole('button', { name: 'SNS 가입 약관 동의 닫기' }).click();
  await expect(dialog).toBeHidden();
});

test('parked login errors open an accessible modal that closes with Escape', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('linkzip_auth_error', JSON.stringify({ kind: 'account-not-found', detail: '테스트 로그인 오류' })));
  await page.goto('/');
  const dialog = page.getByRole('dialog', { name: '로그인' });
  const closeButton = page.getByRole('button', { name: '로그인 창 닫기' });

  await expect(dialog).toBeVisible();
  await expect(closeButton).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('button', { name: 'Google로 로그인' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('legal and unknown public routes remain reachable', async ({ page }) => {
  await page.goto('/privacy');
  await expect(page.getByRole('heading', { name: /개인정보처리방침/ })).toBeVisible();

  await page.goto('/this-route-must-not-exist');
  await expect(page.getByRole('heading', { name: '프로필을 찾을 수 없습니다' })).toBeVisible();
});
