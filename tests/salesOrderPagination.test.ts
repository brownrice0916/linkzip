import assert from 'node:assert/strict';
import test from 'node:test';

import {
  SALES_ORDER_PAGE_SIZE,
  mergeSalesOrderPages,
  sliceSalesOrderPage,
} from '../src/domain/salesOrderPagination.ts';

test('limits an initial 5,000-order result to the most recent 50 records', () => {
  const orders = Array.from({ length: 5_000 }, (_, index) => ({ id: `order-${index}` }));
  const page = sliceSalesOrderPage(orders);

  assert.equal(SALES_ORDER_PAGE_SIZE, 50);
  assert.equal(page.items.length, 50);
  assert.equal(page.items[0]?.id, 'order-0');
  assert.equal(page.items[49]?.id, 'order-49');
  assert.equal(page.hasMore, true);
});

test('marks a short final sales-order page as complete', () => {
  const page = sliceSalesOrderPage([{ id: 'order-1' }, { id: 'order-2' }]);
  assert.equal(page.hasMore, false);
});

test('merges cursor pages without duplicate order ids', () => {
  const merged = mergeSalesOrderPages(
    [{ id: 'order-1', status: 'pending' }, { id: 'order-2', status: 'paid' }],
    [{ id: 'order-2', status: 'cancelled' }, { id: 'order-3', status: 'paid' }],
  );

  assert.deepEqual(merged, [
    { id: 'order-1', status: 'pending' },
    { id: 'order-2', status: 'cancelled' },
    { id: 'order-3', status: 'paid' },
  ]);
});
