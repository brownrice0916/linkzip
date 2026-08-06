import assert from "node:assert/strict";
import test from "node:test";

import {
  OPERATIONAL_EVENT_CODES,
  paymentOperationalEvent,
  summarizeOpenPaymentRecords,
} from "./operationalMonitoring.js";

test("builds stable structured payment alert fields", () => {
  assert.deepEqual(paymentOperationalEvent(
    OPERATIONAL_EVENT_CODES.paymentConfirmationMismatch,
    {orderNumber: "LZ-20260803-AAAAAAAAAA"},
  ), {
    eventCategory: "payment-integrity",
    eventCode: "PAYMENT_CONFIRMATION_MISMATCH",
    service: "linkzip-payments",
    requiresOperatorReview: true,
    orderNumber: "LZ-20260803-AAAAAAAAAA",
  });
});

test("summarizes open payment records without creating unbounded logs", () => {
  const incidents = Array.from({length: 23}, (_, index) => `incident-${index}`);
  const alerts = ["alert-1", "alert-2"];
  const summary = summarizeOpenPaymentRecords(incidents, alerts);
  assert.equal(summary.openIncidentCount, 23);
  assert.equal(summary.openAlertCount, 2);
  assert.equal(summary.incidentIds.length, 20);
  assert.equal(summary.resultsTruncated, true);
});
