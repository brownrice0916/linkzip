import { expect, test, type Page } from '@playwright/test';

const seedSignedInUser = async (page: Page, access: 'user' | 'admin' | 'network-error', delay = 0) => {
  await page.addInitScript(({ requestedAccess, requestedDelay }) => {
    const account = {
      uid: 'e2e-site-admin-user',
      email: 'member@linkzip.test',
      password: 'unused',
      data: {
        profile: { name: '권한 테스트', username: 'access-test', bio: '', avatarUrl: '' },
        profileWorkspaces: [],
        activeProfileId: 'primary',
        membershipPlan: 'basic',
        onboardingCompleted: true,
      },
    };
    localStorage.setItem('linkzip:e2e:account', JSON.stringify(account));
    localStorage.setItem('linkzip:e2e:session', account.uid);
    sessionStorage.setItem('linkzip:e2e:site-admin-access', requestedAccess);
    sessionStorage.setItem('linkzip:e2e:site-admin-delay', String(requestedDelay));
  }, { requestedAccess: access, requestedDelay: delay });
};

const mockAdminRequests = async (page: Page) => {
  await page.route(/cloudfunctions\.net/, async (route) => {
    const url = route.request().url();
    if (url.includes('getSiteAdminDashboard')) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { members: [], invites: [], metrics: {} } }) });
      return;
    }
    if (url.includes('getSiteAdminDiagnostics')) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { clientErrors: [], cspViolations: [] } }) });
      return;
    }
    if (url.includes('listBankTransferOrders')) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ orders: [] }) });
      return;
    }
    await route.abort();
  });
};

test('signed-out visitor is sent to the login flow', async ({ page }) => {
  await page.goto('/site-admin');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: '로그인' })).toBeVisible();
});

test('signed-in non-admin sees a dedicated 403 page without the admin shell', async ({ page }) => {
  await seedSignedInUser(page, 'user');
  await page.goto('/site-admin');
  await expect(page.getByRole('heading', { name: '사이트 관리자 권한이 없습니다.' })).toBeVisible();
  await expect(page.getByText('403', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'LinkZip 관리자' })).toHaveCount(0);
});

test('site admin sees the shell and its data requests are allowed to start', async ({ page }) => {
  await seedSignedInUser(page, 'admin');
  await mockAdminRequests(page);
  await page.goto('/site-admin');
  await expect(page.getByRole('heading', { name: 'LinkZip 관리자' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '운영 요약' })).toBeVisible();
});

test('permission check shows a loading state before mounting the admin shell', async ({ page }) => {
  await seedSignedInUser(page, 'admin', 1000);
  await mockAdminRequests(page);
  await page.goto('/site-admin');
  await expect(page.getByRole('status')).toContainText('관리자 권한을 확인하고 있습니다.');
  await expect(page.getByRole('heading', { name: 'LinkZip 관리자' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'LinkZip 관리자' })).toBeVisible();
});

test('network failure is distinct and retry can complete the permission check', async ({ page }) => {
  await seedSignedInUser(page, 'network-error');
  await mockAdminRequests(page);
  await page.goto('/site-admin');
  await expect(page.getByRole('heading', { name: '네트워크 연결을 확인해주세요.' })).toBeVisible();
  await expect(page.getByText(/Firebase|network-request-failed/i)).toHaveCount(0);

  await page.evaluate(() => sessionStorage.setItem('linkzip:e2e:site-admin-access', 'admin'));
  await page.getByRole('button', { name: '다시 시도' }).click();
  await expect(page.getByRole('heading', { name: 'LinkZip 관리자' })).toBeVisible();
});
