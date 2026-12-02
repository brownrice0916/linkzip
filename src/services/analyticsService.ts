import { getFunctions, httpsCallable } from 'firebase/functions';
import { app, auth } from '../lib/firebase';
import type { AnalyticsDailyItem } from '../store/useStore';
import { normalizeAnalyticsDateRange, shouldRecordAnalyticsForViewer } from '../domain/analytics';

const functions = getFunctions(app, 'asia-northeast3');

async function shouldRecordPublicEvent(ownerUid: string): Promise<boolean> {
  await auth.authStateReady();
  return shouldRecordAnalyticsForViewer(ownerUid, auth.currentUser?.uid);
}

export async function recordPageView(ownerUid: string, targetUsername: string): Promise<void> {
  if (!await shouldRecordPublicEvent(ownerUid)) return;
  const callable = httpsCallable<{ ownerUid: string; targetUsername: string; eventType: 'view' }, {recorded: boolean}>(functions, 'recordPublicAnalytics');
  await callable({ ownerUid, targetUsername, eventType: 'view' });
}

export async function recordPublicLinkClick(ownerUid: string, targetUsername: string, linkId: string): Promise<void> {
  if (!await shouldRecordPublicEvent(ownerUid)) return;
  const callable = httpsCallable<{ ownerUid: string; targetUsername: string; eventType: 'click'; linkId: string }, {recorded: boolean}>(functions, 'recordPublicAnalytics');
  await callable({ ownerUid, targetUsername, eventType: 'click', linkId });
}

export type AnalyticsPageCursor = string;
export type AnalyticsPage = {
  daily: AnalyticsDailyItem[];
  cursor: AnalyticsPageCursor | null;
  hasMore: boolean;
};

export async function fetchAnalyticsPage(
  profileId: string,
  startDate: string,
  endDate: string,
  cursor?: AnalyticsPageCursor | null,
): Promise<AnalyticsPage> {
  const range = normalizeAnalyticsDateRange(startDate, endDate);
  const callable = httpsCallable<{ profileId: string; startDate: string; endDate: string; cursor: string | null }, AnalyticsPage>(functions, 'getProfileAnalytics');
  return (await callable({ profileId, ...range, cursor: cursor || null })).data;
}

export async function resetAnalyticsData(profileId: string): Promise<void> {
  const callable = httpsCallable<{ profileId: string }, { reset: boolean }>(functions, 'resetProfileAnalytics');
  await callable({ profileId });
}
