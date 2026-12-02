const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export type AnalyticsPeriod = 'day' | 'week' | 'month';

export type DailyAnalyticsItem = {
  date: string;
  views: number;
  clicks: number;
  linkClicks?: Record<string, number>;
};

export const ANALYTICS_PAGE_SIZE = 30;

export const normalizeAnalyticsDateRange = (startDate: string, endDate: string) => ({
  startDate: startDate <= endDate ? startDate : endDate,
  endDate: startDate <= endDate ? endDate : startDate,
});

export const sliceAnalyticsPage = <T>(items: T[]) => ({
  items: items.slice(0, ANALYTICS_PAGE_SIZE),
  hasMore: items.length > ANALYTICS_PAGE_SIZE,
});

export const mergeAnalyticsPages = <T extends DailyAnalyticsItem>(current: T[], incoming: T[]) => {
  const byDate = new Map(current.map((item) => [item.date, item]));
  incoming.forEach((item) => byDate.set(item.date, item));
  return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
};

export const toLocalDateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export const filterAnalyticsByPeriod = <T extends DailyAnalyticsItem>(
  items: T[],
  period: AnalyticsPeriod,
  now = new Date(),
) => {
  const days = period === 'day' ? 1 : period === 'week' ? 7 : 30;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  start.setDate(start.getDate() - (days - 1));
  const startKey = toLocalDateKey(start);
  const endKey = toLocalDateKey(now);

  return items.filter((item) => item.date >= startKey && item.date <= endKey);
};

export const filterAnalyticsByDateRange = <T extends DailyAnalyticsItem>(
  items: T[],
  startDate: string,
  endDate: string,
) => {
  const startKey = startDate <= endDate ? startDate : endDate;
  const endKey = startDate <= endDate ? endDate : startDate;

  return items.filter((item) => item.date >= startKey && item.date <= endKey);
};

export const sumAnalytics = (items: DailyAnalyticsItem[]) =>
  items.reduce(
    (total, item) => ({
      views: total.views + Number(item.views || 0),
      clicks: total.clicks + Number(item.clicks || 0),
    }),
    { views: 0, clicks: 0 },
  );

export const sumLinkClicks = (items: DailyAnalyticsItem[]) =>
  items.reduce<Record<string, number>>((totals, item) => {
    Object.entries(item.linkClicks || {}).forEach(([linkId, clicks]) => {
      totals[linkId] = (totals[linkId] || 0) + Number(clicks || 0);
    });
    return totals;
  }, {});

export const formatCtr = (clicks: number, views: number) =>
  views > 0 ? ((clicks / views) * 100).toFixed(1) : '0.0';

export const shouldRecordAnalytics = (
  hostname = typeof window !== 'undefined' ? window.location.hostname : '',
) => !LOCAL_HOSTNAMES.has(hostname.toLowerCase());

export const shouldRecordAnalyticsForViewer = (
  ownerUid: string,
  viewerUid: string | null | undefined,
  hostname = typeof window !== 'undefined' ? window.location.hostname : '',
) => shouldRecordAnalytics(hostname) && viewerUid !== ownerUid;
