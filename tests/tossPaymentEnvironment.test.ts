import assert from 'node:assert/strict';
import test from 'node:test';

import { isTossBillingReviewModeFor, isTossClientKeyAllowed, shouldEnableTossBillingReviewMode } from '../src/services/tossPaymentService.ts';

test('allows only test Toss client keys on loopback origins', () => {
  assert.equal(isTossClientKeyAllowed('test_ck_example', 'http://localhost:5173'), true);
  assert.equal(isTossClientKeyAllowed('live_ck_example', 'http://localhost:5173'), false);
});

test('allows only live Toss client keys on LinkZip production origins', () => {
  assert.equal(isTossClientKeyAllowed('live_ck_example', 'https://linkzip.kr'), true);
  assert.equal(isTossClientKeyAllowed('live_ck_example', 'https://www.linkzip.kr'), true);
  assert.equal(isTossClientKeyAllowed('test_ck_example', 'https://linkzip.kr'), false);
  assert.equal(isTossClientKeyAllowed('live_ck_example', 'https://untrusted.example'), false);
});

test('allows a production test key only when card-review mode is explicitly enabled', () => {
  assert.equal(isTossClientKeyAllowed('test_ck_example', 'https://linkzip.kr', { allowProductionTestKey: true }), true);
  assert.equal(isTossClientKeyAllowed('test_ck_example', 'https://untrusted.example', { allowProductionTestKey: true }), false);
  assert.equal(isTossBillingReviewModeFor('test_ck_example', 'https://linkzip.kr', true), true);
  assert.equal(isTossBillingReviewModeFor('test_ck_example', 'https://linkzip.kr', false), false);
  assert.equal(isTossBillingReviewModeFor('live_ck_example', 'https://linkzip.kr', true), false);
});

test('automatically preserves non-charging review mode when a test billing key is deployed', () => {
  assert.equal(shouldEnableTossBillingReviewMode('test_ck_example', false), true);
  assert.equal(shouldEnableTossBillingReviewMode('live_ck_example', false), false);
  assert.equal(shouldEnableTossBillingReviewMode('live_ck_example', true), true);
});
