import assert from 'node:assert/strict';
import test from 'node:test';

import { hasSalesProducts } from '../src/domain/salesVisibility.ts';

test('hides sales management when the profile has no products', () => {
  assert.equal(hasSalesProducts({ name: '빈 프로필', username: 'empty' }, []), false);
});
test('shows sales management for a nested profile sales product', () => {
  assert.equal(hasSalesProducts({ name: '판매자', username: 'seller' }, [{
    id: 'group',
    type: 'collection',
    title: '모음',
    links: [{ id: 'sales', type: 'sales', title: '상품', salesConfig: { products: [{ id: 'one', name: '상품', price: 1000 }] } }],
  }]), true);
});

test('shows sales management for a standalone store product even when the store is hidden', () => {
  assert.equal(hasSalesProducts({
    name: '판매자',
    username: 'seller',
    storefront: { enabled: false, name: '스토어', description: '', accentColor: '#000000', backgroundColor: '#ffffff', cardStyle: 'soft', products: [{ id: 'one', name: '상품', price: 1000 }] },
  }, []), true);
});
