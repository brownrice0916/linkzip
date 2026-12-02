import assert from "node:assert/strict";
import test from "node:test";
import {addBillingMonthUtc, addBillingPeriodUtc, addBillingYearUtc, billingCycleId, hasActiveBillingLease, shouldRunSubscriptionCharge} from "./membershipBilling.js";

test("monthly billing clamps to the final UTC day", () => {
  assert.equal(addBillingMonthUtc(new Date("2026-01-31T03:00:00.000Z")).toISOString(), "2026-02-28T03:00:00.000Z");
  assert.equal(addBillingMonthUtc(new Date("2028-01-31T03:00:00.000Z")).toISOString(), "2028-02-29T03:00:00.000Z");
});

test("annual billing preserves the billing date and clamps leap day", () => {
  assert.equal(addBillingYearUtc(new Date("2026-08-19T03:00:00.000Z")).toISOString(), "2027-08-19T03:00:00.000Z");
  assert.equal(addBillingYearUtc(new Date("2028-02-29T03:00:00.000Z")).toISOString(), "2029-02-28T03:00:00.000Z");
  assert.equal(addBillingPeriodUtc(new Date("2026-08-19T03:00:00.000Z"), "annual").toISOString(), "2027-08-19T03:00:00.000Z");
});

test("billing cycle ids are stable for scheduler retries", () => {
  const dueAt = new Date("2026-09-18T00:00:00.000Z");
  assert.equal(billingCycleId("naver:user", dueAt), billingCycleId("naver:user", dueAt));
});

test("scheduler excludes canceled and future subscriptions", () => {
  const now = new Date("2026-08-18T12:00:00.000Z");
  assert.equal(shouldRunSubscriptionCharge({billingCycle: "monthly", status: "active", cancelAtPeriodEnd: false, billingAttemptAt: now, now}), true);
  assert.equal(shouldRunSubscriptionCharge({billingCycle: "monthly", status: "active", cancelAtPeriodEnd: true, billingAttemptAt: now, now}), false);
  assert.equal(shouldRunSubscriptionCharge({billingCycle: "monthly", status: "canceled", cancelAtPeriodEnd: false, billingAttemptAt: now, now}), false);
  assert.equal(shouldRunSubscriptionCharge({billingCycle: "monthly", status: "active", cancelAtPeriodEnd: false, billingAttemptAt: new Date(now.getTime() + 1), now}), false);
  assert.equal(shouldRunSubscriptionCharge({billingCycle: "annual", status: "active", cancelAtPeriodEnd: false, billingAttemptAt: now, now}), true);
});

test("active leases prevent a concurrent scheduler claim", () => {
  const now = new Date("2026-08-18T12:00:00.000Z");
  assert.equal(hasActiveBillingLease(new Date(now.getTime() + 1), now), true);
  assert.equal(hasActiveBillingLease(new Date(now.getTime() - 1), now), false);
  assert.equal(hasActiveBillingLease(null, now), false);
});
