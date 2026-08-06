import { expect, test, type Page } from '@playwright/test';

const installSalesAccount = async (page: Page) => {
  const profile = {
    name: 'FUNC-002 링크집',
    username: 'func-002-test',
    bio: '판매 저장 흐름 테스트',
    avatarUrl: '',
    hideWatermark: false,
  };
  const customLinks = [{
    id: 'sales-block',
    type: 'sales',
    blockKind: 'sales',
    title: '테스트 상품',
    isVisible: true,
    salesConfig: {
      salesType: 'digital_file',
      mainText: '테스트 상품',
      description: '주문을 만들지 않는 FUNC-002 테스트 상품입니다.',
      products: [
        { id: 'product-a', name: '첫 번째 상품', price: 1000 },
        { id: 'product-b', name: '선택한 상품', price: 2300 },
      ],
    },
  }];
  const workspace = {
    id: 'primary', profile, templateType: 'preset', templateValue: 'minimalist',
    socialLinks: [], customLinks,
    design: { buttonStyle: 'solid', buttonRoundness: 'full', buttonShadow: 'soft', stickers: [] },
  };
  const account = {
    uid: 'func-002-user',
    email: 'func-002@linkzip.test',
    password: 'E2E-password-1234',
    data: {
      profile, username: profile.username, profileWorkspaces: [workspace], activeProfileId: workspace.id,
      template: { type: workspace.templateType, value: workspace.templateValue }, design: workspace.design,
      socialLinks: [], customLinks, membershipPlan: 'premium', onboardingCompleted: true,
    },
  };

  await page.addInitScript((storedAccount) => {
    localStorage.setItem('linkzip:e2e:account', JSON.stringify(storedAccount));
    localStorage.setItem('linkzip:e2e:session', storedAccount.uid);
  }, account);
};

test('mobile admin saves dirty changes before checkout and keeps the selected product and modal step', async ({ page }) => {
  await installSalesAccount(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/admin/header');

  await page.locator('input[name="name"]').fill('저장 후에도 유지되는 프로필');
  await page.getByRole('button', { name: '프리뷰', exact: true }).click();
  await page.getByRole('button', { name: /첫 번째 상품/ }).click();
  await page.getByRole('button', { name: /선택한 상품/ }).click();
  await page.getByRole('button', { name: '2,300원 구매하기' }).click();
  await page.getByRole('button', { name: '저장하고 계속' }).click();

  await expect(page.getByRole('dialog', { name: '선택한 상품 구매' })).toBeVisible();
  await expect(page.getByText('주문·결제', { exact: true })).toBeVisible();
  await expect(page.getByLabel(/받는 분/)).toBeVisible();
  await expect.poll(async () => page.evaluate(() => {
    const account = JSON.parse(localStorage.getItem('linkzip:e2e:account') || 'null');
    return account?.data?.profile?.name;
  })).toBe('저장 후에도 유지되는 프로필');
  await expect(page.getByText('선택한 상품', { exact: true })).toBeVisible();
});

test('save failure keeps the product detail open and does not advance to order fields', async ({ page }) => {
  await installSalesAccount(page);
  await page.addInitScript(() => sessionStorage.setItem('linkzip:e2e:save-error', 'simulated save failure'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/admin/header');

  await page.locator('input[name="name"]').fill('저장되면 안 되는 변경');
  await page.getByRole('button', { name: '프리뷰', exact: true }).click();
  await page.getByRole('button', { name: /첫 번째 상품/ }).click();
  await page.getByRole('button', { name: '1,000원 구매하기' }).click();
  await page.getByRole('button', { name: '저장하고 계속' }).click();

  await expect(page.getByRole('alert')).toContainText('변경사항을 저장하지 못했습니다');
  await expect(page.getByText('상품 정보', { exact: true }).first()).toBeVisible();
  await expect(page.getByLabel(/받는 분/)).toHaveCount(0);
  await expect.poll(async () => page.evaluate(() => sessionStorage.getItem('linkzip:e2e:save-count'))).toBe('1');
});

test('closing during a slow save stays closed and duplicate checkout clicks share one save', async ({ page }) => {
  await installSalesAccount(page);
  await page.addInitScript(() => sessionStorage.setItem('linkzip:e2e:save-delay', '400'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/admin/header');

  await page.locator('input[name="name"]').fill('느린 저장 변경');
  await page.getByRole('button', { name: '프리뷰', exact: true }).click();
  await page.getByRole('button', { name: /첫 번째 상품/ }).click();
  const purchase = page.getByRole('button', { name: '1,000원 구매하기' });
  await purchase.click();
  await expect(page.getByRole('alertdialog')).toHaveCount(1);
  await page.getByRole('button', { name: '저장하고 계속' }).click();
  const preparingPurchase = page.getByRole('button', { name: '변경사항을 저장하고 있어요' });
  await expect(preparingPurchase).toBeVisible();
  await preparingPurchase.evaluate((button: HTMLButtonElement) => button.click());
  await page.getByRole('button', { name: '뒤로 가기' }).evaluate((button: HTMLButtonElement) => button.click());
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.waitForTimeout(600);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(async () => page.evaluate(() => sessionStorage.getItem('linkzip:e2e:save-count'))).toBe('1');
});

test('desktop admin and public profile still reach checkout without creating an order', async ({ page }) => {
  await installSalesAccount(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/admin/header');
  await page.locator('input[name="name"]').fill('데스크톱 저장 변경');
  await page.getByRole('button', { name: /첫 번째 상품/ }).click();
  await page.getByRole('button', { name: '1,000원 구매하기' }).click();
  await page.getByRole('button', { name: '저장하고 계속' }).click();
  await expect(page.getByLabel(/받는 분/)).toBeVisible();
  await expect.poll(async () => page.evaluate(() => sessionStorage.getItem('linkzip:e2e:save-count'))).toBe('1');

  await page.goto('/func-002-test');
  await page.getByRole('button', { name: /첫 번째 상품/ }).click();
  await page.getByRole('button', { name: '1,000원 구매하기' }).click();
  await expect(page.getByLabel(/받는 분/)).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('linkzip:e2e:save-count'))).toBe('1');
});

test('cancelling the required save keeps the dirty editor state and product detail open', async ({ page }) => {
  await installSalesAccount(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/admin/header');

  const profileName = page.locator('input[name="name"]');
  await profileName.fill('저장을 취소해도 남는 변경');
  await page.getByRole('button', { name: '프리뷰', exact: true }).click();
  await page.getByRole('button', { name: /첫 번째 상품/ }).click();
  await page.getByRole('button', { name: '1,000원 구매하기' }).click();
  await page.getByRole('button', { name: '계속 편집' }).click();

  await expect(page.getByText('상품 정보', { exact: true }).first()).toBeVisible();
  await expect(page.getByLabel(/받는 분/)).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem('linkzip:e2e:save-count'))).toBeNull();
  await page.getByRole('button', { name: '뒤로 가기' }).click();
  await page.getByRole('button', { name: '프리뷰 닫기' }).click();
  await expect(profileName).toHaveValue('저장을 취소해도 남는 변경');
});
