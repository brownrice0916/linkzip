import test from 'node:test';
import assert from 'node:assert/strict';
import { addBillingMonth, addBillingYear } from '../src/domain/membershipSubscription.ts';

test('keeps the same billing day in the next month', () => {
  assert.equal(addBillingMonth(new Date(2026, 7, 18, 12)).getDate(), 18);
});

test('clamps a billing day to the final day of a shorter month', () => {
  const next = addBillingMonth(new Date(2026, 0, 31, 12));
  assert.equal(next.getFullYear(), 2026);
  assert.equal(next.getMonth(), 1);
  assert.equal(next.getDate(), 28);
});

test('uses February 29 in a leap year', () => {
  const next = addBillingMonth(new Date(2028, 0, 31, 12));
  assert.equal(next.getMonth(), 1);
  assert.equal(next.getDate(), 29);
});

test('annual billing preserves the date and clamps leap day', () => {
  const ordinary = addBillingYear(new Date(2026, 7, 19, 12));
  assert.equal(ordinary.getFullYear(), 2027);
  assert.equal(ordinary.getMonth(), 7);
  assert.equal(ordinary.getDate(), 19);

  const leapDay = addBillingYear(new Date(2028, 1, 29, 12));
  assert.equal(leapDay.getFullYear(), 2029);
  assert.equal(leapDay.getMonth(), 1);
  assert.equal(leapDay.getDate(), 28);
});
