export type RefundablePaymentStatus = "PAID" | "PARTIALLY_REFUNDED";

export interface RefundPlan {
  refundAmount: number;
  previouslyRefundedAmount: number;
  remainingBeforeRefund: number;
  totalRefundedAmount: number;
  isFullRefund: boolean;
  nextStatus: "PARTIALLY_REFUNDED" | "REFUNDED";
}

export function planPaymentRefund(input: {
  paidAmount: unknown;
  refundedAmount: unknown;
  requestedAmount?: unknown;
}): RefundPlan {
  const paidAmount = Number(input.paidAmount);
  const previouslyRefundedAmount = Number(input.refundedAmount || 0);
  if (!Number.isSafeInteger(paidAmount) || paidAmount < 1) throw new Error("INVALID_PAID_AMOUNT");
  if (
    !Number.isSafeInteger(previouslyRefundedAmount) ||
    previouslyRefundedAmount < 0 ||
    previouslyRefundedAmount >= paidAmount
  ) throw new Error("INVALID_REFUNDED_AMOUNT");

  const remainingBeforeRefund = paidAmount - previouslyRefundedAmount;
  const refundAmount = input.requestedAmount === undefined || input.requestedAmount === null
    ? remainingBeforeRefund
    : Number(input.requestedAmount);
  if (!Number.isSafeInteger(refundAmount) || refundAmount < 1) throw new Error("INVALID_REFUND_AMOUNT");
  if (refundAmount > remainingBeforeRefund) throw new Error("REFUND_EXCEEDS_REMAINING");

  const totalRefundedAmount = previouslyRefundedAmount + refundAmount;
  const isFullRefund = totalRefundedAmount === paidAmount;
  return {
    refundAmount,
    previouslyRefundedAmount,
    remainingBeforeRefund,
    totalRefundedAmount,
    isFullRefund,
    nextStatus: isFullRefund ? "REFUNDED" : "PARTIALLY_REFUNDED",
  };
}

export type PaymentReconciliationDecision =
  | {action: "finalize-payment"}
  | {action: "finalize-refund"; refundedAmount: number; nextStatus: "PARTIALLY_REFUNDED" | "REFUNDED"}
  | {action: "manual-review"; reason: string};

export function decidePaymentReconciliation(input: {
  orderId: string;
  localStatus: unknown;
  localAmount: unknown;
  localRefundedAmount?: unknown;
  requestedRefundAmount?: unknown;
  providerOrderId: unknown;
  providerTotalAmount: unknown;
  providerStatus: unknown;
  providerCancels?: unknown;
}): PaymentReconciliationDecision {
  const localAmount = Number(input.localAmount);
  if (!Number.isSafeInteger(localAmount) || localAmount < 1) {
    return {action: "manual-review", reason: "invalid-local-amount"};
  }
  if (input.providerOrderId !== input.orderId || Number(input.providerTotalAmount) !== localAmount) {
    return {action: "manual-review", reason: "provider-order-mismatch"};
  }

  const providerStatus = String(input.providerStatus || "");
  const cancels = Array.isArray(input.providerCancels) ? input.providerCancels : [];
  const refundedAmount = cancels.reduce((total, cancel) => {
    const amount = Number((cancel as {cancelAmount?: unknown})?.cancelAmount);
    return Number.isSafeInteger(amount) && amount > 0 ? total + amount : total;
  }, 0);
  if (!Number.isSafeInteger(refundedAmount) || refundedAmount > localAmount) {
    return {action: "manual-review", reason: "invalid-provider-refund-total"};
  }

  if (input.localStatus === "CONFIRMING") {
    if (providerStatus === "DONE" && refundedAmount === 0) return {action: "finalize-payment"};
    return {action: "manual-review", reason: `confirmation-provider-${providerStatus || "unknown"}`};
  }

  if (input.localStatus === "REFUNDING") {
    const previousRefundedAmount = Number(input.localRefundedAmount || 0);
    const requestedRefundAmount = Number(input.requestedRefundAmount);
    if (
      !Number.isSafeInteger(previousRefundedAmount) || previousRefundedAmount < 0 ||
      !Number.isSafeInteger(requestedRefundAmount) || requestedRefundAmount < 1
    ) {
      return {action: "manual-review", reason: "invalid-local-refund-request"};
    }
    const expectedMinimum = previousRefundedAmount + requestedRefundAmount;
    if (
      (providerStatus === "PARTIAL_CANCELED" || providerStatus === "CANCELED") &&
      refundedAmount >= expectedMinimum
    ) {
      return {
        action: "finalize-refund",
        refundedAmount,
        nextStatus: refundedAmount === localAmount ? "REFUNDED" : "PARTIALLY_REFUNDED",
      };
    }
    return {action: "manual-review", reason: `refund-provider-${providerStatus || "unknown"}`};
  }

  return {action: "manual-review", reason: "unsupported-local-status"};
}
