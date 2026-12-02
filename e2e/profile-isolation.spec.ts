import {expect, test, type Page} from '@playwright/test';

async function seed(page: Page) {
  await page.addInitScript(() => {
    const workspaces = ['primary', 'profile-2'].map((id, index) => ({
      id, profile: {name: `프로필 ${index + 1}`, username: `isolated-${index + 1}`, bio: '', avatarUrl: ''},
      templateType: 'preset', templateValue: 'minimalist', socialLinks: [],
      customLinks: [{id: 'same-link', type: 'link', title: `프로필 ${index + 1} 링크`, url: 'https://example.com'}],
      design: {buttonStyle: 'solid', buttonRoundness: 'full', buttonShadow: 'soft', fontFamily: 'Inter'},
    }));
    const account = {uid: 'e2e-independent-owner', email: 'independent@linkzip.test', password: 'unused', data: {
      profile: workspaces[0].profile, profileWorkspaces: workspaces, activeProfileId: 'primary',
      membershipPlan: 'premium', membershipGrant: 'beta_lifetime', onboardingCompleted: true,
      pageViews: 9999, alimtalkSettings: {apiKey: 'first-key', isEnabled: true},
    }};
    localStorage.setItem('linkzip:e2e:account', JSON.stringify(account));
    localStorage.setItem('linkzip:e2e:session', account.uid);
  });
}
const switchProfile = (page: Page, id: string) => page.evaluate(async (profileId) => {
  const {useStore} = await import('/src/store/useStore.ts');
  useStore.getState().switchProfileWorkspace(profileId);
}, id);
const today = () => new Intl.DateTimeFormat('en-CA', {year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date());

test('page performance is zero for a fresh profile and the first profile retains its own counts', async ({page}) => {
  await seed(page);
  const calls: string[] = [];
  await page.route(/cloudfunctions\.net/, async (route) => {
    const request = route.request().postDataJSON()?.data || {};
    const action = route.request().url().split('/').at(-1);
    let data: object = {};
    if (action === 'getProfileAnalytics') {
      calls.push(request.profileId);
      data = {daily: request.profileId === 'primary' ? [{date: today(), views: 321, clicks: 12, linkClicks: {'same-link': 12}}] : [], cursor: null, hasMore: false};
    }
    await route.fulfill({headers: {'access-control-allow-origin': '*'}, json: {data}});
  });
  await page.goto('/admin/analyze');
  const views = page.getByText('페이지 조회수', {exact: true}).locator('../..');
  await expect(views).toContainText('321');
  await switchProfile(page, 'profile-2');
  await expect(page.getByText('통계를 불러오는 중입니다.')).toHaveCount(0);
  await expect(views).toContainText('0');
  await expect(views).not.toContainText('321');
  const state = await page.evaluate(async () => {
    const {useStore} = await import('/src/store/useStore.ts');
    const state = useStore.getState();
    return {views: state.pageViews, daily: state.analyticsDailyHistory, linkClicks: state.analyticsLinkClicks, apiKey: state.alimtalkSettings.apiKey};
  });
  expect(state).toEqual({views: 0, daily: [], linkClicks: {}, apiKey: ''});
  await switchProfile(page, 'primary');
  await expect(views).toContainText('321');
  expect(calls).toEqual(['primary', 'profile-2', 'primary']);
});

test('an old analytics response cannot populate a new profile after switching', async ({page}) => {
  await seed(page);
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => {releaseFirst = resolve;});
  let firstStarted = false;
  await page.route(/cloudfunctions\.net.*getProfileAnalytics/, async (route) => {
    const {profileId} = route.request().postDataJSON().data;
    if (profileId === 'primary') {firstStarted = true; await firstGate;}
    await route.fulfill({headers: {'access-control-allow-origin': '*'}, json: {data: {
      daily: profileId === 'primary' ? [{date: today(), views: 777, clicks: 77, linkClicks: {'same-link': 77}}] : [], cursor: null, hasMore: false,
    }}});
  });
  await page.goto('/admin/analyze');
  await expect.poll(() => firstStarted).toBe(true);
  await switchProfile(page, 'profile-2');
  await expect(page.getByText('통계를 불러오는 중입니다.')).toHaveCount(0);
  const oldResponse = page.waitForResponse((response) => response.url().includes('getProfileAnalytics') && response.request().postDataJSON()?.data?.profileId === 'primary');
  releaseFirst();
  await oldResponse;
  await page.evaluate(() => new Promise(requestAnimationFrame));
  const views = page.getByText('페이지 조회수', {exact: true}).locator('../..');
  await expect(views).toContainText('0');
  await expect(views).not.toContainText('777');
  const active = await page.evaluate(async () => {
    const {useStore} = await import('/src/store/useStore.ts');
    return {id: useStore.getState().activeProfileId, views: useStore.getState().pageViews};
  });
  expect(active).toEqual({id: 'profile-2', views: 0});
});

test('customer lists request the active profile and do not reuse the prior profile count', async ({page}) => {
  await seed(page);
  const calls: string[] = [];
  await page.route(/cloudfunctions\.net/, async (route) => {
    const action = route.request().url().split('/').at(-1);
    const {profileId} = route.request().postDataJSON()?.data || {};
    let data: object = {};
    if (action === 'listCustomerData') {
      calls.push(profileId);
      data = {records: profileId === 'primary' ? [{id: 'first-customer', blockId: 'first-form', email: 'first@example.com', createdAt: new Date().toISOString()}] : []};
    }
    await route.fulfill({headers: {'access-control-allow-origin': '*'}, json: {data}});
  });
  await page.goto('/admin/automation');
  await expect(page.getByText('총 1개', {exact: true})).toBeVisible();
  await switchProfile(page, 'profile-2');
  await expect(page.getByText('총 0개', {exact: true})).toBeVisible();
  expect(calls).toEqual(['primary', 'profile-2']);
  await switchProfile(page, 'primary');
  await expect(page.getByText('총 1개', {exact: true})).toBeVisible();
});
