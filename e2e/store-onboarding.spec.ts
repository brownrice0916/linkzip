import { expect, test } from '@playwright/test';

const signup = async (page: import('@playwright/test').Page, prefix: string) => {
  const email = `${prefix}-${Date.now()}@linkzip.test`;
  await page.goto('/signup');
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel(/비밀번호/).fill('E2E-password-1234');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: '가입하기' }).click();
  await page.getByLabel('이메일 인증코드').fill('123456');
  await page.getByRole('button', { name: '인증하고 가입 완료' }).click();
  await expect(page).toHaveURL(/\/admin(?:\/|$)/);
};

test('new store setup continues to a full-page product editor and saves the product', async ({ page }) => {
  await signup(page, 'store');

  await page.goto('/admin/store');
  await page.getByRole('button', { name: '다음' }).click();
  await expect(page.getByLabel('스토어 이름')).toHaveValue('');
  await expect(page.getByLabel('스토어 소개')).toHaveValue('');
  await page.getByLabel('스토어 이름').fill('E2E 스토어');
  await page.getByLabel('스토어 소개').fill('스토어 온보딩 테스트');
  await page.getByRole('button', { name: /만들고 상품 등록/ }).click();

  await expect(page).toHaveURL(/\/admin\/store\/products\/new\?type=digital_file/);
  await expect(page.getByRole('heading', { name: '판매할 상품을 등록해 주세요' })).toBeVisible();
  await page.getByLabel('상품명').fill('E2E 디지털 가이드');
  await page.getByLabel('판매 가격').fill('1200');
  await page.getByLabel('재고 수량').fill('10');
  await page.locator('input[type="file"]').nth(1).setInputFiles({
    name: 'guide.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('e2e digital product'),
  });
  await page.getByRole('button', { name: '상품 등록 완료' }).click();
  await expect(page).toHaveURL(/\/admin\/store\?section=products&saved=1/);
  await expect(page.getByText('E2E 디지털 가이드')).toBeVisible();

  await page.getByRole('button', { name: 'E2E 디지털 가이드 수정' }).click();
  await expect(page).toHaveURL(/\/admin\/store\/products\/.+\/edit/);
  await page.getByLabel('상품명').fill('수정된 E2E 가이드');
  await page.getByRole('button', { name: '변경사항 저장' }).last().click();
  await expect(page.getByText('수정된 E2E 가이드')).toBeVisible();
});

test('seller can create a private store first and add a digital product later', async ({ page }) => {
  await signup(page, 'digital-store');
  await page.goto('/admin/store');
  await page.getByRole('button', { name: '다음' }).click();
  await page.getByLabel('스토어 이름').fill('디지털 상품 스토어');
  await page.getByRole('button', { name: '상품은 나중에 등록' }).click();
  await expect(page).toHaveURL(/section=products&saved=1/);
  await expect(page.getByText('아직 등록된 상품이 없어요')).toBeVisible();

  await page.getByRole('button', { name: '첫 상품 등록하기' }).click();
  await page.getByLabel('상품명').fill('E2E 템플릿');
  await page.getByLabel('판매 가격').fill('5000');
  await page.getByLabel('재고 수량').fill('20');
  await page.locator('input[type="file"]').nth(1).setInputFiles({
    name: 'template.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from('e2e template'),
  });
  await page.getByRole('button', { name: '상품 등록 완료' }).click();
  await expect(page.getByText('E2E 템플릿')).toBeVisible();
  await expect(page.getByText('template.zip')).toBeVisible();

  await page.goto('/admin/store?section=design');
  await expect(page.getByRole('heading', { name: '스토어 미리보기' })).toBeVisible();
  await expect(page.getByRole('button', { name: '모바일' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'PC' }).click();
  await expect(page.getByRole('button', { name: 'PC' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('E2E 템플릿')).toBeVisible();
});

test('store setup keeps entered information visible when saving fails', async ({ page }) => {
  await signup(page, 'failed-store');
  await page.goto('/admin/store');
  await page.getByRole('button', { name: '다음' }).click();
  await page.getByLabel('스토어 이름').fill('저장 실패 테스트');
  await page.evaluate(() => sessionStorage.setItem('linkzip:e2e:save-error', '의도된 저장 실패'));
  await page.getByRole('button', { name: /스토어 만들고 상품 등록하기/ }).click();
  await expect(page.getByRole('alert')).toContainText('의도된 저장 실패');
  await expect(page.getByLabel('스토어 이름')).toHaveValue('저장 실패 테스트');
  await expect(page).toHaveURL(/\/admin\/store$/);
});

test('account without a LinkZip username is guided to finish basic onboarding', async ({ page }) => {
  await signup(page, 'missing-username');
  await page.evaluate(() => {
    const key = 'linkzip:e2e:account';
    const account = JSON.parse(localStorage.getItem(key) || '{}');
    account.data.profile = { ...account.data.profile, username: '' };
    account.data.username = '';
    account.data.profileWorkspaces = account.data.profileWorkspaces.map((workspace: { profile: Record<string, unknown> }) => ({
      ...workspace,
      profile: { ...workspace.profile, username: '' },
    }));
    localStorage.setItem(key, JSON.stringify(account));
  });
  await page.reload();
  await page.goto('/admin/store');
  await expect(page.getByRole('heading', { name: '링크집 기본 설정이 먼저 필요해요' })).toBeVisible();
  await expect(page.getByRole('button', { name: '링크집 기본 설정하기' })).toBeVisible();
});
