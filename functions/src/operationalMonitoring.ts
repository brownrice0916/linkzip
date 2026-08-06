export const OPERATIONAL_EVENT_CODES = {
  paymentConfirmationNetworkError: "PAYMENT_CONFIRMATION_NETWORK_ERROR",
  paymentConfirmationMismatch: "PAYMENT_CONFIRMATION_MISMATCH",
  paymentRefundNetworkError: "PAYMENT_REFUND_NETWORK_ERROR",
  paymentRefundProviderError: "PAYMENT_REFUND_PROVIDER_ERROR",
  paymentRefundMismatch: "PAYMENT_REFUND_MISMATCH",
  paymentReconciliationFailed: "PAYMENT_RECONCILIATION_FAILED",
  paymentManualReviewRequired: "PAYMENT_MANUAL_REVIEW_REQUIRED",
  paymentOpenIncidents: "PAYMENT_OPEN_INCIDENTS",
} as const;

export type OperationalEventCode = typeof OPERATIONAL_EVENT_CODES[keyof typeof OPERATIONAL_EVENT_CODES];

export const paymentOperationalEvent = (
  eventCode: OperationalEventCode,
  details: Record<string, unknown> = {},
) => ({
  eventCategory: "payment-integrity",
  eventCode,
  service: "linkzip-payments",
  requiresOperatorReview: true,
  ...details,
});

export const summarizeOpenPaymentRecords = (
  incidentIds: string[],
  alertIds: string[],
  limit = 20,
) => ({
  openIncidentCount: incidentIds.length,
  openAlertCount: alertIds.length,
  incidentIds: incidentIds.slice(0, limit),
  alertIds: alertIds.slice(0, limit),
  resultsTruncated: incidentIds.length > limit || alertIds.length > limit,
});
