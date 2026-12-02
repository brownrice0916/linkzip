import assert from "node:assert/strict";
import test from "node:test";

import {
  assertPaymentCallbackMatchesOrder,
  decidePaymentReconciliation,
  isTossConfirmationOutcomeUncertain,
  planPaymentRefund,
  providerPaymentMatches,
  tossSecretRoleForPayment,
} from "./paymentOperations.js";

test("paid and in-flight callbacks require the exact stored payment key", () => {
  assert.equal(assertPaymentCallbackMatchesOrder({
    localStatus: "PAID", localAmount: 12000, callbackAmount: 12000,
    storedPaymentKey: "pay_original", callbackPaymentKey: "pay_original",
  }), "return-paid");
  assert.equal(assertPaymentCallbackMatchesOrder({
    localStatus: "CONFIRMING", localAmount: 12000, callbackAmount: 12000,
    pendingPaymentKey: "pay_original", callbackPaymentKey: "pay_original",
  }), "resume-confirmation");
  assert.throws(() => assertPaymentCallbackMatchesOrder({
    localStatus: "PAID", localAmount: 12000, callbackAmount: 12000,
    storedPaymentKey: "pay_original", callbackPaymentKey: "pay_attacker",
  }), /PAYMENT_KEY_MISMATCH/);
  assert.throws(() => assertPaymentCallbackMatchesOrder({
    localStatus: "CONFIRMING", localAmount: 12000, callbackAmount: 12000,
    pendingPaymentKey: "pay_original", callbackPaymentKey: "pay_attacker",
  }), /PAYMENT_KEY_MISMATCH/);
});

test("provider success must match order, amount, payment key, and DONE status", () => {
  const base = {orderId: "LZ-20260819-AAAAAAAAAA", amount: 12000, paymentKey: "pay_original"};
  assert.equal(providerPaymentMatches({...base, provider: {orderId: base.orderId, totalAmount: 12000, paymentKey: "pay_original", status: "DONE"}}), true);
  assert.equal(providerPaymentMatches({...base, provider: {orderId: base.orderId, totalAmount: 12000, paymentKey: "pay_other", status: "DONE"}}), false);
  assert.equal(providerPaymentMatches({...base, provider: {orderId: base.orderId, totalAmount: 12000, paymentKey: "pay_original", status: "IN_PROGRESS"}}), false);
});

test("ambiguous Toss errors retain the operation for lookup reconciliation", () => {
  assert.equal(isTossConfirmationOutcomeUncertain(400, "ALREADY_PROCESSED_PAYMENT"), true);
  assert.equal(isTossConfirmationOutcomeUncertain(429, "TOO_MANY_REQUESTS_ERROR"), true);
  assert.equal(isTossConfirmationOutcomeUncertain(503, "UNKNOWN"), true);
  assert.equal(isTossConfirmationOutcomeUncertain(400, "INVALID_REQUEST"), false);
});

test("selects the merchant secret that created each payment", () => {
  assert.equal(tossSecretRoleForPayment({kind: "sales", paymentProvider: "toss"}), "sales");
  assert.equal(tossSecretRoleForPayment({kind: "donation", paymentProvider: "toss"}), "sales");
  assert.equal(tossSecretRoleForPayment({kind: "membership", paymentProvider: "toss"}), "default");
  assert.equal(tossSecretRoleForPayment({kind: "membership", paymentProvider: "toss_billing"}), "billing");
});

test("plans a full refund when amount is omitted", () => {
  assert.deepEqual(planPaymentRefund({paidAmount: 20000, refundedAmount: 0}), {
    refundAmount: 20000,
    previouslyRefundedAmount: 0,
    remainingBeforeRefund: 20000,
    totalRefundedAmount: 20000,
    isFullRefund: true,
    nextStatus: "REFUNDED",
  });
});

test("plans sequential partial refunds against the remaining balance", () => {
  assert.deepEqual(planPaymentRefund({paidAmount: 20000, refundedAmount: 3000, requestedAmount: 5000}), {
    refundAmount: 5000,
    previouslyRefundedAmount: 3000,
    remainingBeforeRefund: 17000,
    totalRefundedAmount: 8000,
    isFullRefund: false,
    nextStatus: "PARTIALLY_REFUNDED",
  });
});

test("rejects zero, fractional, and over-balance refunds", () => {
  assert.throws(() => planPaymentRefund({paidAmount: 10000, refundedAmount: 0, requestedAmount: 0}), /INVALID_REFUND_AMOUNT/);
  assert.throws(() => planPaymentRefund({paidAmount: 10000, refundedAmount: 0, requestedAmount: 1.5}), /INVALID_REFUND_AMOUNT/);
  assert.throws(() => planPaymentRefund({paidAmount: 10000, refundedAmount: 4000, requestedAmount: 6001}), /REFUND_EXCEEDS_REMAINING/);
});

test("reconciles a confirmed provider payment without trusting mismatched amounts", () => {
  assert.deepEqual(decidePaymentReconciliation({
    orderId: "LZ-20260803-AAAAAAAAAA",
    localStatus: "CONFIRMING",
    localAmount: 12000,
    providerOrderId: "LZ-20260803-AAAAAAAAAA",
    providerTotalAmount: 12000,
    providerStatus: "DONE",
  }), {action: "finalize-payment"});
  assert.deepEqual(decidePaymentReconciliation({
    orderId: "LZ-20260803-AAAAAAAAAA",
    localStatus: "CONFIRMING",
    localAmount: 12000,
    providerOrderId: "LZ-20260803-AAAAAAAAAA",
    providerTotalAmount: 13000,
    providerStatus: "DONE",
  }), {action: "manual-review", reason: "provider-order-mismatch"});
});

test("finalizes a stale refund only after provider cancellation covers the request", () => {
  const base = {
    orderId: "LZ-20260803-BBBBBBBBBB",
    localStatus: "REFUNDING",
    localAmount: 20000,
    localRefundedAmount: 3000,
    requestedRefundAmount: 5000,
    providerOrderId: "LZ-20260803-BBBBBBBBBB",
    providerTotalAmount: 20000,
    providerStatus: "PARTIAL_CANCELED",
  };
  assert.deepEqual(decidePaymentReconciliation({
    ...base,
    providerCancels: [{cancelAmount: 3000}, {cancelAmount: 5000}],
  }), {action: "finalize-refund", refundedAmount: 8000, nextStatus: "PARTIALLY_REFUNDED"});
  assert.deepEqual(decidePaymentReconciliation({
    ...base,
    providerCancels: [{cancelAmount: 3000}],
  }), {action: "manual-review", reason: "refund-provider-PARTIAL_CANCELED"});
});

test("maps a provider full cancellation to a fully refunded local payment", () => {
  assert.deepEqual(decidePaymentReconciliation({
    orderId: "DN-20260803-CCCCCCCCCC",
    localStatus: "REFUNDING",
    localAmount: 10000,
    localRefundedAmount: 4000,
    requestedRefundAmount: 6000,
    providerOrderId: "DN-20260803-CCCCCCCCCC",
    providerTotalAmount: 10000,
    providerStatus: "CANCELED",
    providerCancels: [{cancelAmount: 4000}, {cancelAmount: 6000}],
  }), {action: "finalize-refund", refundedAmount: 10000, nextStatus: "REFUNDED"});
});
