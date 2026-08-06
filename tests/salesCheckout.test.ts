import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveCheckoutProductIndex } from '../src/domain/salesCheckout.ts';
import type { CustomLink } from '../src/store/useStore.ts';

const salesBlock = (overrides: Partial<CustomLink> = {}): CustomLink => ({
  id: 'sales-block',
  type: 'sales',
  title: '상품',
  isVisible: true,
  salesConfig: {
    mainText: '상품',
    products: [
      { id: 'first', name: '첫 상품', price: 1000 },
      { id: 'selected', name: '선택 상품', price: 2000 },
    ],
  },
  ...overrides,
});

test('restores the selected product by id after saved data replaces the block object', () => {
  const savedBlock = salesBlock({ salesConfig: { ...salesBlock().salesConfig!, products: [...salesBlock().salesConfig!.products] } });
  assert.equal(resolveCheckoutProductIndex(savedBlock, 'selected'), 1);
});

test('does not continue checkout when the selected product was deleted during save', () => {
  const savedBlock = salesBlock({ salesConfig: { ...salesBlock().salesConfig!, products: [{ id: 'first', name: '첫 상품', price: 1000 }] } });
  assert.equal(resolveCheckoutProductIndex(savedBlock, 'selected'), -1);
});

test('does not continue checkout when the sales block became private during save', () => {
  assert.equal(resolveCheckoutProductIndex(salesBlock({ isVisible: false }), 'selected'), -1);
});

test('does not continue checkout when the sales block was deleted during save', () => {
  assert.equal(resolveCheckoutProductIndex(null, 'selected'), -1);
});
