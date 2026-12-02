import { expect, test, type Page } from '@playwright/test';

const seedProfiles = async (page: Page) => {
  await page.addInitScript(() => {
    const workspaces = ['primary', 'profile-2'].map((id, index) => ({
      id,
      profile: { name: `프로필 ${index + 1}`, username: `dm-profile-${index + 1}`, bio: '', avatarUrl: '' },
      templateType: 'preset', templateValue: 'minimalist', socialLinks: [], customLinks: [],
      design: { buttonStyle: 'solid', buttonRoundness: 'full', buttonShadow: 'soft', fontFamily: 'Inter' },
    }));
    const account = {
      uid: 'e2e-dm-owner', email: 'dm@linkzip.test', password: 'unused',
      data: { profile: workspaces[0].profile, profileWorkspaces: workspaces, activeProfileId: 'primary', membershipPlan: 'premium', membershipGrant: 'beta_lifetime', onboardingCompleted: true },
    };
    localStorage.setItem('linkzip:e2e:account', JSON.stringify(account));
    localStorage.setItem('linkzip:e2e:session', account.uid);
  });
};

const switchProfile = async (page: Page, profileId: string) => {
  await page.evaluate(async (id) => {
    const { useStore } = await import('/src/store/useStore.ts');
    useStore.getState().switchProfileWorkspace(id);
  }, profileId);
};

const ruleFor = (id: string) => ({
  id: `${id}-rule`, keyword: id, responseMessage: `${id} 전용 답장`,
  targetLinkUrl: 'https://example.com', isActive: true,
});

test('each profile loads, saves and disconnects only its own Instagram connection', async ({ page }) => {
  await seedProfiles(page);
  const requests: Array<{ action: string; profileId: string; rules?: ReturnType<typeof ruleFor>[] }> = [];
  const connections: Record<string, { connected: boolean; username?: string; rules?: ReturnType<typeof ruleFor>[] }> = {
    primary: { connected: true, username: 'first_instagram', rules: [ruleFor('primary')] },
    'profile-2': { connected: false },
  };
  await page.route(/cloudfunctions\.net/, async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers });
      return;
    }
    const action = route.request().url().split('/').pop()!;
    const payload = route.request().postDataJSON()?.data || {};
    requests.push({ action, ...payload });
    let data: object = {};
    if (action === 'getInstagramConnectionStatus') data = connections[payload.profileId] || { connected: false };
    if (action === 'saveInstagramAutomationRules') {
      connections[payload.profileId].rules = payload.rules;
      data = { saved: true, count: payload.rules.length };
    }
    if (action === 'disconnectInstagram') {
      connections[payload.profileId] = { connected: false };
      data = { disconnected: true };
    }
    if (action === 'listInstagramMedia') data = { media: [] };
    await route.fulfill({ headers, json: { data } });
  });

  await page.goto('/admin/marketing');
  await expect(page.getByText(/@first_instagram.*연동 완료/)).toBeVisible();
  await expect(page.getByText('💬 "primary 전용 답장"')).toBeVisible();

  await switchProfile(page, 'profile-2');
  await expect(page.getByRole('button', { name: '인스타그램 계정 연동', exact: true })).toBeEnabled();
  await expect(page.getByText(/first_instagram/)).toHaveCount(0);
  await expect(page.getByText('💬 "primary 전용 답장"')).toHaveCount(0);

  connections['profile-2'] = { connected: true, username: 'second_instagram', rules: [ruleFor('profile-2')] };
  await switchProfile(page, 'primary');
  await expect(page.getByText(/@first_instagram.*연동 완료/)).toBeVisible();
  await switchProfile(page, 'profile-2');
  await expect(page.getByText(/@second_instagram.*연동 완료/)).toBeVisible();
  await expect(page.getByText('💬 "profile-2 전용 답장"')).toBeVisible();
  await page.getByRole('button', { name: '규칙 삭제' }).click();
  await expect.poll(() => connections['profile-2'].rules?.length).toBe(0);
  expect(connections.primary.rules).toEqual([ruleFor('primary')]);

  await page.getByRole('button', { name: '연동 해제', exact: true }).click();
  await page.getByRole('button', { name: '해제', exact: true }).click();
  await expect(page.getByRole('button', { name: '인스타그램 계정 연동', exact: true })).toBeEnabled();
  await switchProfile(page, 'primary');
  await expect(page.getByText(/@first_instagram.*연동 완료/)).toBeVisible();
  await expect(page.getByText('💬 "primary 전용 답장"')).toBeVisible();
  expect(requests.filter((request) => request.action === 'disconnectInstagram').map((request) => request.profileId)).toEqual(['profile-2']);
  expect(requests.filter((request) => request.action === 'saveInstagramAutomationRules').every((request) => (
    request.rules?.every((rule) => rule.id === `${request.profileId}-rule`)
  ))).toBe(true);
});

test('OAuth return restores the profile that started the connection', async ({ page }) => {
  await seedProfiles(page);
  const requestedProfiles: string[] = [];
  await page.route(/cloudfunctions\.net.*getInstagramConnectionStatus/, async (route) => {
    requestedProfiles.push(route.request().postDataJSON()?.data.profileId);
    await route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { data: { connected: true, username: 'second_instagram', rules: [] } } });
  });
  await page.goto('/admin/marketing?instagram=connected&profileId=profile-2');
  await expect(page.getByText(/@second_instagram.*연동 완료/)).toBeVisible();
  expect(requestedProfiles).toEqual(['profile-2']);
  await expect(page).toHaveURL(/\/admin\/marketing$/);
});
