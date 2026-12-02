import { expect, test } from '@playwright/test';

const accountKey = 'linkzip:e2e:account';

const assertNoViewportOverflow = async (page: Parameters<typeof test>[0]['page']) => {
  const overflow = await page.evaluate(() => ({
    body: document.body.scrollWidth - document.body.clientWidth,
    document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }));

  expect(overflow.body).toBeLessThanOrEqual(1);
  expect(overflow.document).toBeLessThanOrEqual(1);
};

const createAccount = async (page: Parameters<typeof test>[0]['page']) => {
  const email = `responsive-${Date.now()}-${Math.random().toString(36).slice(2)}@linkzip.test`;

  await page.goto('/signup');
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel(/비밀번호/).fill('E2E-password-1234');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: '가입하기' }).click();
  await page.getByLabel('이메일 인증코드').fill('123456');
  await page.getByRole('button', { name: '인증하고 가입 완료' }).click();
  await expect(page).toHaveURL(/\/admin(?:\/|$)/);
};

test.describe('mobile and tablet layout regression', () => {
  test('public entry and account forms never create sideways page scrolling', async ({ page }) => {
    for (const path of ['/', '/login', '/signup', '/privacy']) {
      await page.goto(path);
      await assertNoViewportOverflow(page);
    }
  });

  test('a long public profile keeps one working vertical document scroller', async ({ page }) => {
    await createAccount(page);

    const username = await page.evaluate((key) => {
      const account = JSON.parse(localStorage.getItem(key) || 'null');
      const workspace = account.data.profileWorkspaces[0];
      const seedLink = {
        id: 'responsive-link',
        type: 'link',
        title: '모바일 스크롤 회귀 링크',
        url: 'https://example.com',
        isVisible: true,
      };
      workspace.customLinks = Array.from({ length: 28 }, (_, index) => ({
        ...seedLink,
        id: `${seedLink.id}-${index}`,
        title: `${seedLink.title} ${index + 1}`,
      }));
      account.data.customLinks = workspace.customLinks;
      localStorage.setItem(key, JSON.stringify(account));
      return workspace.profile.username;
    }, accountKey);

    await page.goto(`/${username}`);
    await expect(page.locator('[data-public-profile="true"]')).toBeVisible();
    await assertNoViewportOverflow(page);

    const initial = await page.evaluate(() => ({
      bodyOverflow: getComputedStyle(document.body).overflowY,
      documentOverflow: getComputedStyle(document.documentElement).overflowY,
      height: document.documentElement.scrollHeight,
      viewport: window.innerHeight,
      y: window.scrollY,
    }));
    expect(initial.bodyOverflow).not.toBe('hidden');
    expect(initial.documentOverflow).not.toBe('hidden');
    expect(initial.height).toBeGreaterThan(initial.viewport * 2);

    await page.evaluate(() => window.scrollTo(0, Math.min(900, document.documentElement.scrollHeight - innerHeight)));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(initial.y + 100);
  });

  test('admin editor fits phone and tablet viewports without page-level sideways scrolling', async ({ page }) => {
    await createAccount(page);
    await page.goto('/admin/header');
    await expect(page.locator('input[name="name"]')).toBeVisible();
    await assertNoViewportOverflow(page);

    const viewportState = await page.evaluate(() => ({
      height: window.innerHeight,
      shellHeight: document.querySelector<HTMLElement>('.admin-shell')?.getBoundingClientRect().height ?? 0,
      bodyOverflowX: getComputedStyle(document.body).overflowX,
    }));
    expect(viewportState.shellHeight).toBeLessThanOrEqual(viewportState.height + 1);
    expect(viewportState.bodyOverflowX).not.toBe('auto');
  });

  test('mobile navigation exposes Instagram DM automation', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'Mobile navigation is only rendered on touch-sized layouts.');
    await createAccount(page);
    await page.goto('/admin/content');

    const dmTab = page.getByRole('button', { name: 'DM', exact: true });
    await expect(dmTab).toBeVisible();
    await dmTab.click();

    await expect(page).toHaveURL(/\/admin\/marketing$/);
    await expect(page.getByRole('heading', { name: '인스타그램 DM 자동 발송' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '카카오 알림톡' })).toBeVisible();
    await page.getByRole('button', { name: '연동 시작' }).click();
    await expect(page.getByRole('dialog', { name: 'SOLAPI 알림톡 연결' })).toBeVisible();
    await expect(page.getByLabel('SOLAPI API Secret')).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: '연동 창 닫기' }).click();
    await expect(page.locator('.linkzip-admin')).toHaveClass(/mobile-standalone-page/);
    await expect(page.locator('.admin-live-preview')).toBeHidden();

    const mobileDmLayout = await page.evaluate(() => {
      const toolbar = document.querySelector<HTMLElement>('.mobile-admin-toolbar');
      const panel = document.querySelector<HTMLElement>('.admin-main-panel');
      if (!toolbar || !panel) return null;
      const toolbarBox = toolbar.getBoundingClientRect();
      const panelBox = panel.getBoundingClientRect();
      return {
        toolbarBottom: toolbarBox.bottom,
        panelTop: panelBox.top,
        panelBottom: panelBox.bottom,
        viewportHeight: window.innerHeight,
      };
    });
    expect(mobileDmLayout).not.toBeNull();
    expect(Math.abs((mobileDmLayout?.panelTop ?? 0) - (mobileDmLayout?.toolbarBottom ?? 0))).toBeLessThanOrEqual(1);
    expect(Math.abs((mobileDmLayout?.panelBottom ?? 0) - (mobileDmLayout?.viewportHeight ?? 0))).toBeLessThanOrEqual(1);
    await assertNoViewportOverflow(page);
  });
});
