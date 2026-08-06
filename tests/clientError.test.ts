import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createClientErrorReport,
  isNonActionableInjectedBridgeError,
  normalizeErrorRoute,
  redactDiagnosticText,
} from '../src/domain/clientError.ts';

test('client diagnostics remove PII and URL secrets before transport', () => {
  const sanitized = redactDiagnosticText(
    'buyer@example.com 010-1234-5678 https://linkzip.kr/admin?token=private#draft',
    500,
  );
  assert.equal(sanitized, '[email] [phone] https://linkzip.kr/admin');
});

test('client route normalization does not expose public usernames', () => {
  assert.equal(normalizeErrorRoute('/grain'), '/:profile');
  assert.equal(normalizeErrorRoute('/grain/guestbook?author=private'), '/:profile/guestbook');
  assert.equal(normalizeErrorRoute('/admin/analyze?uid=private'), '/admin/analyze');
});

test('creates a minimal sanitized report without browser or storage data', () => {
  const report = createClientErrorReport({
    kind: 'window-error',
    error: new Error('Order LZ-20260803-A1B2C3D4E5 failed for buyer@example.com'),
    route: '/grain/shop?phone=01012345678',
    release: 'web-2026-08-03T10:00:00Z',
  });
  assert.equal(report?.message, 'Order [order] failed for [email]');
  assert.equal(report?.route, '/:profile/shop');
  assert.equal(Object.hasOwn(report || {}, 'userAgent'), false);
});

test('ignores only known native WebView bridge errors', () => {
  assert.equal(isNonActionableInjectedBridgeError(
    "undefined is not an object (evaluating 'window.webkit.messageHandlers')",
  ), true);
  assert.equal(isNonActionableInjectedBridgeError(
    'Error invoking postMessage: Java object is gone',
  ), true);
  assert.equal(isNonActionableInjectedBridgeError('Failed to execute postMessage'), false);

  const report = createClientErrorReport({
    kind: 'unhandled-rejection',
    error: new Error('Error invoking postMessage: Java object is gone'),
    route: '/grain',
    release: 'test',
  });
  assert.equal(report, null);
});
