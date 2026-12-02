import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ANALYTICS_PAGE_SIZE,
  filterAnalyticsByPeriod,
  formatCtr,
  mergeAnalyticsPages,
  normalizeAnalyticsDateRange,
  sliceAnalyticsPage,
  shouldRecordAnalytics,
  shouldRecordAnalyticsForViewer,
  sumAnalytics,
  sumLinkClicks,
} from '../src/domain/analytics.ts';

test('does not record analytics on local development hosts', () => {
  assert.equal(shouldRecordAnalytics('localhost'), false);
  assert.equal(shouldRecordAnalytics('127.0.0.1'), false);
  assert.equal(shouldRecordAnalytics('::1'), false);
  assert.equal(shouldRecordAnalytics('[::1]'), false);
});

test('records analytics on production hosts', () => {
  assert.equal(shouldRecordAnalytics('linkzip.kr'), true);
  assert.equal(shouldRecordAnalytics('www.linkzip.kr'), true);
});

test('does not record the profile owner as a view or click on any signed-in device', () => {
  assert.equal(shouldRecordAnalyticsForViewer('owner-uid', 'owner-uid', 'linkzip.kr'), false);
  assert.equal(shouldRecordAnalyticsForViewer('owner-uid', 'visitor-uid', 'linkzip.kr'), true);
  assert.equal(shouldRecordAnalyticsForViewer('owner-uid', null, 'linkzip.kr'), true);
  assert.equal(shouldRecordAnalyticsForViewer('owner-uid', 'owner-uid', 'localhost'), false);
});

const history = [
  { date: '2026-06-28', views: 10, clicks: 1 },
  { date: '2026-07-20', views: 20, clicks: 2 },
  { date: '2026-07-22', views: 30, clicks: 3 },
  { date: '2026-07-28', views: 40, clicks: 4 },
];

test('filters daily, weekly and monthly analytics ranges', () => {
  const now = new Date(2026, 6, 28, 12, 0, 0);

  assert.deepEqual(filterAnalyticsByPeriod(history, 'day', now).map((item) => item.date), ['2026-07-28']);
  assert.deepEqual(filterAnalyticsByPeriod(history, 'week', now).map((item) => item.date), ['2026-07-22', '2026-07-28']);
  assert.deepEqual(filterAnalyticsByPeriod(history, 'month', now).map((item) => item.date), ['2026-07-20', '2026-07-22', '2026-07-28']);
});

test('sums views and clicks from the selected analytics range', () => {
  assert.deepEqual(sumAnalytics(history.slice(1)), { views: 90, clicks: 9 });
});

test('sums per-link clicks only from the selected analytics range', () => {
  const daily = [
    { date: '2026-07-27', views: 10, clicks: 4, linkClicks: { first: 3, second: 1 } },
    { date: '2026-07-28', views: 20, clicks: 5, linkClicks: { first: 2, third: 3 } },
    { date: '2026-07-29', views: 30, clicks: 7 },
  ];

  assert.deepEqual(sumLinkClicks(daily.slice(1)), { first: 2, third: 3 });
});

test('uses the selected period views for every CTR display', () => {
  assert.equal(formatCtr(47, 582), '8.1');
  assert.equal(formatCtr(47, 800), '5.9');
  assert.equal(formatCtr(0, 0), '0.0');
});

test('limits the first analytics page even when 5,000 daily records exist', () => {
  const records = Array.from({ length: 5_000 }, (_, index) => ({
    date: String(5_000 - index).padStart(4, '0'),
    views: index,
    clicks: 0,
  }));

  const page = sliceAnalyticsPage(records);

  assert.equal(page.items.length, ANALYTICS_PAGE_SIZE);
  assert.equal(page.hasMore, true);
  assert.equal(page.items[0]?.date, '5000');
  assert.equal(page.items.at(-1)?.date, '4971');
});

test('normalizes reversed analytics date ranges', () => {
  assert.deepEqual(normalizeAnalyticsDateRange('2026-08-06', '2026-07-01'), {
    startDate: '2026-07-01',
    endDate: '2026-08-06',
  });
});

test('deduplicates analytics days while merging paginated results', () => {
  const current = [
    { date: '2026-08-06', views: 10, clicks: 1 },
    { date: '2026-08-05', views: 9, clicks: 1 },
  ];
  const next = [
    { date: '2026-08-05', views: 12, clicks: 2 },
    { date: '2026-08-04', views: 8, clicks: 0 },
  ];

  assert.deepEqual(mergeAnalyticsPages(current, next), [
    { date: '2026-08-06', views: 10, clicks: 1 },
    { date: '2026-08-05', views: 12, clicks: 2 },
    { date: '2026-08-04', views: 8, clicks: 0 },
  ]);
});
