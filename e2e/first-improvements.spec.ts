import { expect, test, type Page } from '@playwright/test';

const workspace = (index: number, customLinks: unknown[] = []) => ({
  id: index === 0 ? 'primary' : `profile-${index + 1}`,
  profile: {
    name: index === 0 ? '접근성 테스트 링크집' : `테스트 링크집 ${index + 1}`,
    username: index === 0 ? 'first-improvement-test' : `first-improvement-test-${index + 1}`,
    bio: '1차 개선 검증용 공개 프로필',
    avatarUrl: '',
    hideWatermark: false,
  },
  templateType: 'preset',
  templateValue: 'minimalist',
  socialLinks: [],
  customLinks,
  design: { buttonStyle: 'solid', buttonRoundness: 'full', buttonShadow: 'soft', stickers: [] },
});

const installAccount = async (
  page: Page,
  options: { profileCount?: number; publicError?: string } = {},
) => {
  const workspaces = Array.from({ length: options.profileCount ?? 1 }, (_, index) => workspace(index));
  const active = workspaces[0];
  const account = {
    uid: 'first-improvement-user',
    email: 'first-improvement@linkzip.test',
    password: 'E2E-password-1234',
    data: {
      profile: active.profile,
      username: active.profile.username,
      profileWorkspaces: workspaces,
      activeProfileId: active.id,
      template: { type: active.templateType, value: active.templateValue },
      design: active.design,
      socialLinks: [],
      customLinks: active.customLinks,
      membershipPlan: 'premium',
      onboardingCompleted: true,
    },
  };

  await page.addInitScript(({ storedAccount, errorCode }) => {
    localStorage.setItem('linkzip:e2e:account', JSON.stringify(storedAccount));
    localStorage.setItem('linkzip:e2e:session', storedAccount.uid);
    if (errorCode && !sessionStorage.getItem('linkzip:e2e:public-profile-error-initialized')) {
      sessionStorage.setItem('linkzip:e2e:public-profile-error', errorCode);
      sessionStorage.setItem('linkzip:e2e:public-profile-error-initialized', '1');
    }
  }, { storedAccount: account, errorCode: options.publicError });
};

const expectNoConsoleErrors = (page: Page) => {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return () => expect(errors).toEqual([]);
};

test('public profile renders a real canonical QR and Korean empty state', async ({ page }) => {
  const assertNoConsoleErrors = expectNoConsoleErrors(page);
  await installAccount(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/first-improvement-test');

  await expect(page.getByText('아직 등록된 링크가 없습니다.')).toBeVisible();
  const qr = page.getByRole('img', { name: '접근성 테스트 링크집 공개 프로필 QR 코드' });
  await expect(qr).toBeVisible();
  await expect(qr).toHaveAttribute('data-qr-value', 'https://linkzip.kr/first-improvement-test');
  await expect(qr.locator('canvas')).toHaveAttribute('aria-hidden', 'true');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://linkzip.kr/first-improvement-test');
  assertNoConsoleErrors();
});

test('missing, retryable, and permission public-profile states stay distinct', async ({ page }) => {
  await installAccount(page, { publicError: 'unavailable' });
  await page.goto('/first-improvement-test');

  await expect(page.getByRole('heading', { name: '프로필을 불러오지 못했습니다' })).toBeVisible();
  const retry = page.getByRole('button', { name: '다시 시도' });
  await retry.focus();
  await expect(retry).toBeFocused();
  expect(await retry.evaluate((element) => getComputedStyle(element).boxShadow)).not.toBe('none');

  await page.evaluate(() => sessionStorage.removeItem('linkzip:e2e:public-profile-error'));
  await retry.click();
  await expect(page.getByRole('heading', { name: '접근성 테스트 링크집' })).toBeVisible();

  await page.goto('/profile-that-does-not-exist');
  await expect(page.getByRole('heading', { name: '프로필을 찾을 수 없습니다' })).toBeVisible();
  await expect(page.getByRole('button', { name: '다시 시도' })).toHaveCount(0);

  await page.evaluate(() => sessionStorage.setItem('linkzip:e2e:public-profile-error', 'permission-denied'));
  await page.goto('/another-profile');
  await expect(page.getByRole('heading', { name: '프로필을 불러올 권한이 없습니다' })).toBeVisible();
  await expect(page.getByRole('button', { name: '다시 시도' })).toHaveCount(0);
});

test('all six legacy onboarding paths replace to the integrated onboarding route', async ({ page }) => {
  await installAccount(page);
  for (const legacyPath of [
    '/onboarding/survey',
    '/onboarding/layout',
    '/onboarding/template',
    '/onboarding/sns',
    '/onboarding/links',
    '/onboarding/profile',
  ]) {
    await page.goto(legacyPath);
    await expect(page).toHaveURL(/\/onboarding$/);
    await expect(page.getByRole('heading', { name: /링크집을 어떻게\s*활용할 예정인가요/ })).toBeVisible();
  }
  await page.reload();
  await expect(page).toHaveURL(/\/onboarding$/);
});

test('mobile profile cards use the row width and expose 44px touch controls', async ({ page }) => {
  await installAccount(page, { profileCount: 2 });

  for (const width of [360, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/admin');
    const cards = page.locator('main article');
    await expect(cards).toHaveCount(2);
    const dimensions = await cards.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().width));
    dimensions.forEach((cardWidth) => expect(cardWidth).toBeGreaterThan(width - 50));

    const deleteButtons = page.getByRole('button', { name: /프로필 삭제$/ });
    for (let index = 0; index < await deleteButtons.count(); index += 1) {
      const box = await deleteButtons.nth(index).boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
  }
});

test('landing auth buttons stay single-line and inside 320-390px headers', async ({ page }) => {
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    for (const name of ['로그인', '회원가입']) {
      const button = page.getByRole('button', { name, exact: true });
      const metrics = await button.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return { left: rect.left, right: rect.right, height: rect.height, whiteSpace: getComputedStyle(element).whiteSpace };
      });
      expect(metrics.left).toBeGreaterThanOrEqual(0);
      expect(metrics.right).toBeLessThanOrEqual(width);
      expect(metrics.height).toBeGreaterThanOrEqual(44);
      expect(metrics.whiteSpace).toBe('nowrap');
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
  }
});
