import assert from 'node:assert/strict';
import test from 'node:test';

import { parseTossPaymentCallback, redactTossCallbackUrl } from '../src/domain/paymentCallback.ts';

const params = (values: Record<string, string>) => new URLSearchParams(values);

test('parses a valid callback for each payment kind', () => {
  assert.deepEqual(parseTossPaymentCallback(params({
    paymentKey: 'payment-key',
    orderId: 'lz-20260803-a1b2c3d4e5',
    amount: '12000',
  }), 'sales'), {
    paymentKey: 'payment-key',
    orderId: 'LZ-20260803-A1B2C3D4E5',
    amount: 12000,
  });
  assert.ok(parseTossPaymentCallback(params({paymentKey: 'key', orderId: 'DN-20260803-A1B2C3D4E5', amount: '1000'}), 'donation'));
  assert.ok(parseTossPaymentCallback(params({paymentKey: 'key', orderId: 'MB-20260803-A1B2C3D4E5', amount: '9900'}), 'membership'));
});

test('rejects a callback routed to the wrong payment flow', () => {
  assert.equal(parseTossPaymentCallback(params({
    paymentKey: 'payment-key',
    orderId: 'DN-20260803-A1B2C3D4E5',
    amount: '12000',
  }), 'sales'), null);
});

test('rejects missing, fractional, non-positive, and unsafe amounts', () => {
  const base = {paymentKey: 'key', orderId: 'LZ-20260803-A1B2C3D4E5'};
  for (const amount of ['', '0', '-1', '1.5', '9007199254740992', '12won']) {
    assert.equal(parseTossPaymentCallback(params({...base, amount}), 'sales'), null);
  }
});

test('removes Toss callback credentials while preserving navigation context', () => {
  assert.equal(redactTossCallbackUrl('https://linkzip.kr/payment/success?paymentKey=secret&orderId=LZ-1&amount=1000&profile=grain'), '/payment/success?profile=grain');
  assert.equal(redactTossCallbackUrl('https://linkzip.kr/payment/plan/billing/success?authKey=once&customerKey=lz_user'), '/payment/plan/billing/success');
});
