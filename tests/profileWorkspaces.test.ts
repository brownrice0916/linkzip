import test from 'node:test';
import assert from 'node:assert/strict';
import { resetLinkThemeOverrides, useStore } from '../src/store/useStore.ts';

test('resets link overrides recursively when applying a theme', () => {
  const links = resetLinkThemeOverrides([
    {
      id: 'collection',
      title: '컬렉션',
      type: 'collection',
      buttonColor: '#ff0000',
      customStyle: { borderRadius: 12, opacity: 50 },
      links: [
        { id: 'nested', title: '내부 링크', type: 'link', buttonTextColor: '#00ff00', customStyle: { fontSize: 18 } },
        { id: 'form', title: '정보 수집', type: 'customer_info', customerInfoConfig: { mainText: '소식 받기', submitButtonText: '제출하기', submitButtonColor: '#ff0000', submitButtonTextColor: '#ffffff' } },
      ],
    },
  ]);

  assert.equal(links[0].buttonColor, undefined);
  assert.equal(links[0].customStyle, undefined);
  assert.equal(links[0].links?.[0].buttonTextColor, undefined);
  assert.equal(links[0].links?.[0].customStyle, undefined);
  assert.equal(Object.hasOwn(links[0], 'buttonColor'), false);
  assert.equal(Object.hasOwn(links[0], 'customStyle'), false);
  assert.equal(Object.hasOwn(links[0].links?.[0] || {}, 'buttonTextColor'), false);
  assert.equal(Object.hasOwn(links[0].links?.[0] || {}, 'customStyle'), false);
  assert.equal(links[0].links?.[1].customerInfoConfig?.submitButtonText, '제출하기');
  assert.equal(Object.hasOwn(links[0].links?.[1].customerInfoConfig || {}, 'submitButtonColor'), false);
  assert.equal(Object.hasOwn(links[0].links?.[1].customerInfoConfig || {}, 'submitButtonTextColor'), false);
});

test('applies global button design over individual link overrides', () => {
  useStore.setState({
    customLinks: [{ id: 'custom-link', title: '커스텀 링크', type: 'link', buttonColor: '#ff0000', customStyle: { opacity: 40 } }],
    undoStack: [],
    redoStack: [],
  });

  useStore.getState().setDesignSettings({ buttonColor: '#0000ff', buttonOpacity: 75 });

  assert.equal(useStore.getState().buttonColor, '#0000ff');
  assert.equal(useStore.getState().buttonOpacity, 75);
  assert.equal(useStore.getState().customLinks[0].buttonColor, undefined);
  assert.equal(useStore.getState().customLinks[0].customStyle, undefined);
});

test('persists page text weight and restores the saved value on cancel', () => {
  useStore.setState({
    profile: { name: '굵기 테스트', username: 'weight-test', bio: '', avatarUrl: '' },
    profileWorkspaces: [],
    activeProfileId: 'primary',
    customLinks: [],
    socialLinks: [],
    pageTextWeight: undefined,
    isDirty: false,
    undoStack: [],
    redoStack: [],
  });

  useStore.getState().setDesignSettings({ pageTextWeight: 600 });
  useStore.getState().markSaved();

  assert.equal(useStore.getState().pageTextWeight, 600);
  assert.equal(useStore.getState().profileWorkspaces[0].design.pageTextWeight, 600);

  useStore.getState().setDesignSettings({ pageTextWeight: 300 });
  useStore.getState().cancelChanges();

  assert.equal(useStore.getState().pageTextWeight, 600);
  assert.equal(useStore.getState().profileWorkspaces[0].design.pageTextWeight, 600);
});

test('persists a profile announcement banner and restores it on cancel', () => {
  useStore.setState({
    profile: {
      name: '공지 테스트',
      username: 'announcement-test',
      bio: '',
      avatarUrl: '',
      announcementBanner: {
        enabled: true,
        text: '첫 번째 공지',
        backgroundColor: '#314D91',
        textColor: '#FFD1E8',
        speed: 'normal',
        durationSeconds: 42,
        url: 'https://example.com/first',
      },
    },
    profileWorkspaces: [],
    activeProfileId: 'primary',
    customLinks: [],
    socialLinks: [],
    isDirty: false,
    undoStack: [],
    redoStack: [],
  });

  useStore.getState().markSaved();
  assert.equal(useStore.getState().profileWorkspaces[0].profile.announcementBanner?.text, '첫 번째 공지');

  useStore.getState().setProfile({
    ...useStore.getState().profile,
    announcementBanner: {
      ...useStore.getState().profile.announcementBanner!,
      text: '저장하지 않은 공지',
      speed: 'fast',
      durationSeconds: 55,
    },
  });
  useStore.getState().cancelChanges();

  assert.equal(useStore.getState().profile.announcementBanner?.text, '첫 번째 공지');
  assert.equal(useStore.getState().profile.announcementBanner?.speed, 'normal');
  assert.equal(useStore.getState().profile.announcementBanner?.durationSeconds, 42);
});

test('keeps profile content isolated when switching workspaces', () => {
  useStore.setState({
    membershipPlan: 'premium',
    profile: { name: '첫 프로필', username: 'first-profile', bio: '', avatarUrl: '' },
    profileWorkspaces: [],
    activeProfileId: 'primary',
    customLinks: [{ id: 'first-link', title: '첫 링크', type: 'link' }],
    socialLinks: [],
    isDirty: false,
    undoStack: [],
    redoStack: [],
  });

  const secondId = useStore.getState().createProfileWorkspace('두 번째', 'second-profile');
  assert.ok(secondId);
  useStore.getState().addCustomLink({ id: 'second-link', title: '두 번째 링크', type: 'link' });
  useStore.getState().syncActiveProfileWorkspace();

  useStore.getState().switchProfileWorkspace('primary');
  assert.equal(useStore.getState().profile.username, 'first-profile');
  assert.deepEqual(useStore.getState().customLinks.map((link) => link.id), ['first-link']);

  useStore.getState().switchProfileWorkspace(secondId);
  assert.equal(useStore.getState().profile.username, 'second-profile');
  assert.deepEqual(useStore.getState().customLinks.map((link) => link.id), ['second-link']);
});

test('adds new root blocks to the bottom of the list', () => {
  useStore.setState({
    customLinks: [{ id: 'first-link', title: '첫 링크', type: 'link' }],
    isDirty: false,
    undoStack: [],
    redoStack: [],
  });

  useStore.getState().addCustomLink({ id: 'second-link', title: '두 번째 링크', type: 'link' });

  assert.deepEqual(useStore.getState().customLinks.map((link) => link.id), ['first-link', 'second-link']);
});

test('blocks profile creation at the current plan limit inside the store', () => {
  useStore.setState({
    membershipPlan: 'standard',
    profile: { name: '프로필 1', username: 'profile-1', bio: '', avatarUrl: '' },
    profileWorkspaces: Array.from({ length: 3 }, (_, index) => ({
      id: index === 0 ? 'primary' : `profile-${index + 1}`,
      profile: { name: `프로필 ${index + 1}`, username: `profile-${index + 1}`, bio: '', avatarUrl: '' },
      templateType: 'preset' as const,
      templateValue: 'minimalist',
      socialLinks: [],
      customLinks: [],
      design: { buttonStyle: 'solid' as const, buttonRoundness: 'full' as const, buttonShadow: 'soft' as const, fontFamily: 'Inter' },
    })),
    activeProfileId: 'primary',
    customLinks: [],
    socialLinks: [],
    isDirty: false,
    undoStack: [],
    redoStack: [],
  });

  const createdId = useStore.getState().createProfileWorkspace('프로필 4', 'profile-4');

  assert.equal(createdId, null);
  assert.equal(useStore.getState().profileWorkspaces.length, 3);
});

test('caps profile social links at five inside the store', () => {
  const socialLinks = Array.from({ length: 7 }, (_, index) => ({
    id: `social-${index + 1}`,
    platform: 'instagram',
    url: `https://instagram.com/profile-${index + 1}`,
  }));
  useStore.setState({ socialLinks: [], isDirty: false, undoStack: [], redoStack: [] });

  useStore.getState().setSocialLinks(socialLinks);
  assert.deepEqual(useStore.getState().socialLinks.map((link) => link.id), [
    'social-1',
    'social-2',
    'social-3',
    'social-4',
    'social-5',
  ]);

  useStore.getState().addSocialLink({
    id: 'social-6',
    platform: 'youtube',
    url: 'https://youtube.com/@profile-6',
  });
  assert.equal(useStore.getState().socialLinks.length, 5);
});

test('clears DM connection and rules when creating, switching, loading, or deleting the active profile', () => {
  const rule = { id: 'first-dm', keyword: '링크', responseMessage: '첫 답장', targetLinkUrl: 'https://example.com/first', isActive: true };
  useStore.setState({
    membershipPlan: 'premium',
    profile: { name: '첫 프로필', username: 'dm-first', bio: '', avatarUrl: '' },
    profileWorkspaces: [], activeProfileId: 'primary', customLinks: [], socialLinks: [],
    instagramAccount: 'first_instagram', dmRules: [rule], isDirty: false, undoStack: [], redoStack: [],
  });
  const secondId = useStore.getState().createProfileWorkspace('두 번째', 'dm-second');
  assert.ok(secondId);
  assert.equal(useStore.getState().instagramAccount, '');
  assert.deepEqual(useStore.getState().dmRules, []);

  useStore.setState({ instagramAccount: 'second_instagram', dmRules: [{ ...rule, id: 'second-dm' }] });
  useStore.getState().switchProfileWorkspace('primary');
  assert.equal(useStore.getState().instagramAccount, '');
  assert.deepEqual(useStore.getState().dmRules, []);
  // Server-owned DM data must never be copied into public profile/design data.
  assert.equal(JSON.stringify(useStore.getState().profileWorkspaces).includes('second_instagram'), false);

  useStore.setState({ instagramAccount: 'first_instagram', dmRules: [rule] });
  useStore.getState().loadData({ profileWorkspaces: useStore.getState().profileWorkspaces, activeProfileId: secondId });
  assert.equal(useStore.getState().instagramAccount, '');
  assert.deepEqual(useStore.getState().dmRules, []);

  useStore.setState({ instagramAccount: 'second_instagram', dmRules: [rule] });
  useStore.getState().deleteProfileWorkspace(secondId);
  assert.equal(useStore.getState().activeProfileId, 'primary');
  assert.equal(useStore.getState().instagramAccount, '');
  assert.deepEqual(useStore.getState().dmRules, []);
});

test('new workspaces start with empty analytics, team and integration state and restore only their own settings', () => {
  const firstTeam = [{ id: 'first-team', name: '첫 팀원', email: 'first@example.com', role: 'editor' as const }];
  const firstSettings = { apiKey: 'first-key', apiSecret: 'first-secret', senderPhone: '01012345678', templateCode: 'first-template', isEnabled: true };
  useStore.setState({
    membershipPlan: 'premium', profile: { name: '첫 프로필', username: 'isolated-first', bio: '', avatarUrl: '' },
    profileWorkspaces: [], activeProfileId: 'primary', customLinks: [{ id: 'same-link', type: 'link', title: '첫 링크', clicks: 99 }], socialLinks: [],
    teamMembers: firstTeam, alimtalkSettings: firstSettings, metaAccessToken: 'first-token',
    pageViews: 500, analyticsDailyHistory: [{ date: '2026-11-08', views: 500, clicks: 99 }], analyticsLinkClicks: { 'same-link': 99 },
    instagramAccount: 'first_account', dmRules: [], undoStack: [], redoStack: [], isDirty: false,
  });
  const secondId = useStore.getState().createProfileWorkspace('새 프로필', 'isolated-second')!;
  assert.ok(secondId);
  assert.equal(useStore.getState().pageViews, 0);
  assert.deepEqual(useStore.getState().analyticsDailyHistory, []);
  assert.deepEqual(useStore.getState().analyticsLinkClicks, {});
  assert.deepEqual(useStore.getState().teamMembers, []);
  assert.equal(useStore.getState().metaAccessToken, '');
  assert.equal(useStore.getState().alimtalkSettings.isEnabled, false);
  assert.equal(useStore.getState().alimtalkSettings.apiKey, '');
  assert.deepEqual(useStore.getState().undoStack, []);

  useStore.getState().setAlimtalkSettings({ apiKey: 'second-key', isEnabled: true });
  useStore.getState().setMetaAccessToken('second-token');
  useStore.getState().switchProfileWorkspace('primary');
  assert.deepEqual(useStore.getState().teamMembers, firstTeam);
  assert.equal(useStore.getState().alimtalkSettings.apiKey, 'first-key');
  assert.equal(useStore.getState().metaAccessToken, 'first-token');
  assert.equal(useStore.getState().pageViews, 0, 'refetch statistics instead of reusing the prior profile');
  assert.equal(useStore.getState().customLinks[0].clicks, 0);

  useStore.getState().switchProfileWorkspace(secondId);
  assert.equal(useStore.getState().alimtalkSettings.apiKey, 'second-key');
  assert.equal(useStore.getState().metaAccessToken, 'second-token');
  assert.deepEqual(useStore.getState().teamMembers, []);
});

test('legacy account-wide settings migrate only to primary when reloading a secondary profile', () => {
  const workspaces = ['primary', 'profile-2'].map((id) => ({
    id, profile: { name: id, username: id, bio: '', avatarUrl: '' }, templateType: 'preset' as const, templateValue: 'minimalist',
    socialLinks: [], customLinks: [], design: { buttonStyle: 'solid' as const, buttonRoundness: 'full' as const, buttonShadow: 'soft' as const, fontFamily: 'Inter' },
  }));
  const legacySettings = { apiKey: 'legacy-key', apiSecret: '', senderPhone: '', templateCode: '', isEnabled: true };
  useStore.getState().loadData({ profileWorkspaces: workspaces, activeProfileId: 'profile-2', alimtalkSettings: legacySettings, metaAccessToken: 'legacy-token', pageViews: 1234 });
  assert.equal(useStore.getState().alimtalkSettings.apiKey, '');
  assert.equal(useStore.getState().metaAccessToken, '');
  assert.equal(useStore.getState().pageViews, 0);
  useStore.getState().switchProfileWorkspace('primary');
  assert.equal(useStore.getState().alimtalkSettings.apiKey, 'legacy-key');
  assert.equal(useStore.getState().metaAccessToken, 'legacy-token');
});
