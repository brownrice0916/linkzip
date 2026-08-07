import assert from 'node:assert/strict';
import test from 'node:test';
import { classifySiteAdminAccessError, hasSiteAdminAccess } from '../src/domain/siteAdminAccess.ts';

test('site admin access requires the claim or the verified server allowlisted email', () => {
  assert.equal(hasSiteAdminAccess({ siteAdmin: true }), true);
  assert.equal(hasSiteAdminAccess({ email: 'brownrice0916@gmail.com', email_verified: true }), true);
  assert.equal(hasSiteAdminAccess({ email: 'BROWNRICE0916@GMAIL.COM', email_verified: true }), true);
  assert.equal(hasSiteAdminAccess({ email: 'brownrice0916@gmail.com', email_verified: false }), false);
  assert.equal(hasSiteAdminAccess({ email: 'member@linkzip.test', email_verified: true }), false);
});

test('site admin access errors distinguish retryable network failures', () => {
  assert.equal(classifySiteAdminAccessError({ code: 'auth/network-request-failed' }), 'network');
  assert.equal(classifySiteAdminAccessError({ code: 'functions/unavailable' }), 'network');
  assert.equal(classifySiteAdminAccessError({ code: 'auth/internal-error' }), 'unknown');
  assert.equal(classifySiteAdminAccessError(new Error('Firebase: internal details')), 'unknown');
});
