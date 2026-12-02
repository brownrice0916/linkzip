# Payment monitoring and recovery

## Implemented safeguards

- A Toss confirmation stores `pendingPaymentKey` before calling Toss. This is
  the recovery key if the function stops between the provider response and the
  Firestore transaction.
- The browser stores the pending order in `linkzip_pending_toss_payment` and
  clears it only after the success page receives a confirmed result.
- `monitorStalePaymentOperations` runs every 15 minutes. Confirmations and
  refunds that remain in progress for more than 10 minutes are queried from
  Toss by `orderId`. A matching `DONE` payment is completed locally, and a
  refund is completed only when Toss cancellation history covers the stored
  refund request. Recovered alerts and incidents are marked `resolved`.
- Provider order/amount mismatches, incomplete cancellation totals, terminal
  or unknown provider states, and lookup failures never mutate the payment.
  They remain open in `paymentMonitoringAlerts` and `paymentIncidents` for
  manual review.
- Confirmation/refund network errors and Toss 5xx responses keep the local
  operation lock and recovery data. Definite 4xx failures return the operation
  to its previous retryable state.
- Refund API/network failures and Toss response mismatches create incidents.
- Toss refunds use a per-request idempotency key and a Firestore `REFUNDING`
  lock, so two administrators cannot refund the same remaining balance at the
  same time.
- Paid and in-flight success callbacks must present the exact stored
  `paymentKey`; replaying a paid order with another key cannot mint a new
  digital-download token.
- Initial membership billing attempts that remain `PROCESSING` for more than
  10 minutes are queried by `orderId` every 15 minutes and are activated only
  when order ID, amount, payment key, and provider `DONE` status all match.
- Sales, donation, legacy membership, and billing payments select the same
  merchant secret for confirmation, lookup, and refund. A public production
  origin accepts only `live_` keys; Toss sandbox keys are loopback-only.
- Account deletion first stops the billing schedule and deletes active or
  pending Toss billing keys. If provider deletion cannot be confirmed, account
  deletion stops instead of leaving an unreachable recurring charge.
- Refunds are blocked after payout enters `requesting`, `requested`,
  `in_progress`, or `completed`; an operator must reconcile the payout first.
- A current membership can be automatically refunded only in full. The refund
  locks recurring billing, downgrades the account, and marks the billing key
  for provider deletion. Older-period and partial membership refunds require
  explicit manual review so a historical refund cannot silently cancel the
  wrong current subscription.

## Alert rules to create before launch

The structured alert policies and optional monthly cost budget can be installed
with `npm run monitoring:setup -- --apply`; see
`docs/cloud-operations-monitoring.md` for required notification-channel and
billing-account values.

Create Cloud Monitoring log-based alerts for these messages:

- `Stale payment operations require reconciliation`
- `Toss payment response did not match the stored order`
- `Toss membership response did not match the order`
- `Toss refund response did not match stored order`
- `Toss payment confirmation network error`
- `Toss refund network error`
- `Stale initial membership billing requires reconciliation`

Send alerts to at least two channels (for example email plus Slack/SMS). Keep a
daily Firestore check for open `paymentMonitoringAlerts` and
`paymentIncidents`; log alerts alone can be missed.

## Reconciliation runbook

1. Open the matching `tossPaymentOrders/{orderNumber}` document and note its
   `status`, `amount`, `paymentKey` or `pendingPaymentKey`, and refund fields.
2. Look up the same payment in the Toss merchant console. Compare order ID,
   paid amount, cancellation total, and provider status.
3. Do not retry a refund from the UI while the order is `REFUNDING`. Resolve
   whether Toss processed the request first; the stored request ID is the
   idempotency key.
4. If Toss is paid but LinkZip is still `CONFIRMING`, wait for the next
   scheduled reconciliation and inspect its alert. Perform a controlled repair
   only if automatic reconciliation reports a mismatch or state change. Never
   change it back to `READY` based only on elapsed time.
5. After repairing the order, update the alert and incident to `resolved` with
   the resolver UID, resolution note, and timestamp.

Provider-console comparison and any manual repair must be performed with a
second-person check in production.
