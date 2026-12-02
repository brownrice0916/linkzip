import assert from 'node:assert/strict';
import test from 'node:test';
import { canMoveAfterSales, canMoveFulfillment, matchesOrderFilter, normalizeAfterSalesState, orderPrimaryStatus } from '../src/domain/salesOrderManagement.ts';

const physical = { status: 'paid' as const, fulfillmentStatus: 'preparing' as const, salesType: 'product' as const };

test('allows only forward physical fulfillment transitions after payment', () => {
  assert.equal(canMoveFulfillment(physical, 'shipping'), true);
  assert.equal(canMoveFulfillment(physical, 'delivered'), false);
  assert.equal(canMoveFulfillment({ ...physical, status: 'pending' }, 'shipping'), false);
  assert.equal(canMoveFulfillment({ ...physical, salesType: 'digital_file' }, 'shipping'), false);
});

test('restricts after-sales requests to explicit request, processing and completion steps', () => {
  assert.equal(canMoveAfterSales('none', 'return_requested'), true);
  assert.equal(canMoveAfterSales('return_requested', 'return_processing'), true);
  assert.equal(canMoveAfterSales('return_processing', 'return_completed'), true);
  assert.equal(canMoveAfterSales('none', 'return_completed'), false);
  assert.equal(canMoveAfterSales('return_completed', 'none'), false);
});

test('keeps legacy orders compatible and filters after-sales states', () => {
  assert.equal(normalizeAfterSalesState(undefined), 'none');
  assert.equal(orderPrimaryStatus(physical), '상품 준비 중');
  assert.equal(matchesOrderFilter({ ...physical, afterSalesStatus: 'exchange_requested' }, 'exchange'), true);
  assert.equal(matchesOrderFilter({ ...physical, afterSalesStatus: 'exchange_requested' }, 'refund'), false);
});
