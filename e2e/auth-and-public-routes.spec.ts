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

test('signup form exposes each step and persistent account labels', async ({ page }) => {
  await page.goto('/signup');

  await expect(page.getByRole('heading', { name: '회원가입' })).toBeVisible();
  await expect(page.getByLabel('초대코드', { exact: true })).toBeVisible();
  await expect(page.locator('[aria-label="회원가입 1단계"]')).toBeVisible();
  await expect(page.getByRole('button', { name: '로그인하기' })).toBeVisible();
});

test('login modal traps focus, closes with Escape, and restores focus', async ({ page }) => {
  await page.goto('/');
  const loginTrigger = page.getByRole('button', { name: '로그인', exact: true }).first();
  await loginTrigger.focus();
  await page.evaluate(() => {
    sessionStorage.setItem('linkzip_login_intent', '1');
    window.dispatchEvent(new CustomEvent('linkzip:beta-access-error', { detail: '테스트 로그인 오류' }));
  });
  const dialog = page.getByRole('dialog', { name: '로그인' });
  const closeButton = page.getByRole('button', { name: '로그인 창 닫기' });

  await expect(dialog).toBeVisible();
  await expect(closeButton).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('button', { name: 'Google로 로그인' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(loginTrigger).toBeFocused();
});

test('legal and unknown public routes remain reachable', async ({ page }) => {
  await page.goto('/privacy');
  await expect(page.getByRole('heading', { name: /개인정보처리방침/ })).toBeVisible();

  await page.goto('/this-route-must-not-exist');
  await expect(page.getByRole('heading', { name: '프로필을 찾을 수 없습니다' })).toBeVisible();
});
