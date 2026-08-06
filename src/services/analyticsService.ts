import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { app, db } from '../lib/firebase';
import type { AnalyticsDailyItem } from '../store/useStore';
import {
  ANALYTICS_PAGE_SIZE,
  normalizeAnalyticsDateRange,
  shouldRecordAnalytics,
  sliceAnalyticsPage,
} from '../domain/analytics';

export async function recordPageView(ownerUid: string): Promise<void> {
  if (!shouldRecordAnalytics()) return;
  const callable = httpsCallable<{
    ownerUid: string;
    eventType: 'view';
  }, {recorded: boolean}>(getFunctions(app, 'asia-northeast3'), 'recordPublicAnalytics');
  await callable({ ownerUid, eventType: 'view' });
}

export async function recordPublicLinkClick(ownerUid: string, linkId: string): Promise<void> {
  if (!shouldRecordAnalytics()) return;
  const callable = httpsCallable<{
    ownerUid: string;
    eventType: 'click';
    linkId: string;
  }, {recorded: boolean}>(getFunctions(app, 'asia-northeast3'), 'recordPublicAnalytics');
  await callable({ ownerUid, eventType: 'click', linkId });
}

export type AnalyticsPageCursor = QueryDocumentSnapshot<DocumentData>;

export type AnalyticsPage = {
  daily: AnalyticsDailyItem[];
  cursor: AnalyticsPageCursor | null;
  hasMore: boolean;
};

export async function fetchAnalyticsPage(
  ownerUid: string,
  startDate: string,
  endDate: string,
  cursor?: AnalyticsPageCursor | null,
): Promise<AnalyticsPage> {
  const normalizedRange = normalizeAnalyticsDateRange(startDate, endDate);
  const constraints = [
    where('date', '>=', normalizedRange.startDate),
    where('date', '<=', normalizedRange.endDate),
    orderBy('date', 'desc'),
    ...(cursor ? [startAfter(cursor)] : []),
    limit(ANALYTICS_PAGE_SIZE + 1),
  ];
  const snapshot = await getDocs(query(
    collection(db, 'analytics', ownerUid, 'daily'),
    ...constraints,
  ));
  const sliced = sliceAnalyticsPage(snapshot.docs);

  return {
    daily: sliced.items.map((item) => {
      const data = item.data() as Partial<AnalyticsDailyItem>;
      return {
        date: typeof data.date === 'string' ? data.date : item.id,
        views: Number(data.views || 0),
        clicks: Number(data.clicks || 0),
        ...(data.linkClicks ? { linkClicks: data.linkClicks } : {}),
      };
    }),
    cursor: sliced.items.at(-1) || null,
    hasMore: sliced.hasMore,
  };
}

export async function resetAnalyticsData(ownerUid: string): Promise<void> {
  const [dailySnapshot, linksSnapshot] = await Promise.all([
    getDocs(collection(db, 'analytics', ownerUid, 'daily')),
    getDocs(collection(db, 'analytics', ownerUid, 'links')),
  ]);
  const batch = writeBatch(db);
  batch.set(doc(db, 'analytics', ownerUid), { pageViews: 0 }, { merge: true });
  dailySnapshot.docs.forEach((item) => batch.delete(item.ref));
  linksSnapshot.docs.forEach((item) => batch.delete(item.ref));
  await batch.commit();
}
