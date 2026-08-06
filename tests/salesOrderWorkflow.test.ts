import assert from 'node:assert/strict';
import test from 'node:test';

import {
  countSalesOrdersByView,
  matchesSalesOrderView,
  resolveSalesOrderView,
  type SalesOrderWorkflowItem,
} from '../src/domain/salesOrderWorkflow.ts';

const order = (overrides: Partial<SalesOrderWorkflowItem> = {}): SalesOrderWorkflowItem => ({
  orderNumber: 'ORDER-1',
  status: 'pending',
  salesType: 'product',
  fulfillmentStatus: 'payment_pending',
  ...overrides,
});

test('separates deposit reports from unreported payment-pending orders', () => {
  const reported = new Set(['ORDER-1']);
  assert.equal(matchesSalesOrderView(order(), 'deposit_reported', reported), true);
  assert.equal(matchesSalesOrderView(order(), 'payment_pending', reported), false);
  assert.equal(matchesSalesOrderView(order({ orderNumber: 'ORDER-2' }), 'payment_pending', reported), true);
});

test('separates each physical fulfillment step', () => {
  const reported = new Set<string>();
  assert.equal(matchesSalesOrderView(order({ status: 'paid', fulfillmentStatus: 'preparing' }), 'preparing', reported), true);
  assert.equal(matchesSalesOrderView(order({ status: 'paid', fulfillmentStatus: 'shipping' }), 'shipping', reported), true);
  assert.equal(matchesSalesOrderView(order({ status: 'paid', fulfillmentStatus: 'delivered' }), 'delivered', reported), true);
});

test('keeps completed digital orders out of physical shipping views', () => {
  const digital = order({ status: 'paid', salesType: 'digital_file', fulfillmentStatus: 'preparing' });
  const reported = new Set<string>();
  assert.equal(matchesSalesOrderView(digital, 'digital_completed', reported), true);
  assert.equal(matchesSalesOrderView(digital, 'preparing', reported), false);
});

test('normalizes legacy paid physical orders to product preparation', () => {
  const legacyPaid = order({ status: 'paid', fulfillmentStatus: 'payment_pending' });
  assert.equal(resolveSalesOrderView(legacyPaid, new Set()), 'preparing');
});

test('counts orders for a workflow view', () => {
  const orders = [
    order({ orderNumber: 'ORDER-1', status: 'paid', fulfillmentStatus: 'shipping' }),
    order({ orderNumber: 'ORDER-2', status: 'paid', fulfillmentStatus: 'shipping' }),
    order({ orderNumber: 'ORDER-3', status: 'cancelled' }),
  ];
  assert.equal(countSalesOrdersByView(orders, 'shipping', new Set()), 2);
});
