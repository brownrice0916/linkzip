import assert from "node:assert/strict";
import test from "node:test";

import {decidePaymentReconciliation, planPaymentRefund} from "./paymentOperations.js";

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
