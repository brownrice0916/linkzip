# Cloud operations monitoring

## What is implemented

- Payment confirmation, refund, provider mismatch, and reconciliation failures
  emit structured `payment-integrity` ERROR logs with stable `eventCode` values.
- `monitorStalePaymentOperations` attempts provider reconciliation every 15
  minutes and leaves unsafe or mismatched cases open for manual review.
- `reportOpenPaymentIncidents` checks open `paymentIncidents` and
  `paymentMonitoringAlerts` every day at 09:00 Asia/Seoul and emits a reminder.
- `scripts/setup-cloud-operations.mjs` idempotently creates a payment-integrity
  log alert and a general backend ERROR alert. It can also create a monthly,
  project-scoped Cloud Billing budget.

## One-time production setup

Google Cloud CLI and a Monitoring notification channel are required. Use the
full channel resource name printed by:

```sh
gcloud monitoring channels list \
  --project=profilelinks-d81ec \
  --format='table(name,displayName,type,enabled)'
```

Preview without changing cloud resources:

```sh
npm run monitoring:setup
```

Apply the two log alerts:

```sh
LINKZIP_NOTIFICATION_CHANNELS='projects/profilelinks-d81ec/notificationChannels/CHANNEL_ID' \
  npm run monitoring:setup -- --apply
```

For launch, use two comma-separated channels owned by different responders.
To create a project-scoped monthly budget at the same time, also set the billing
account ID and an amount including its currency:

```sh
LINKZIP_NOTIFICATION_CHANNELS='projects/profilelinks-d81ec/notificationChannels/CHANNEL_ID' \
LINKZIP_BILLING_ACCOUNT='000000-000000-000000' \
LINKZIP_MONTHLY_BUDGET='50000KRW' \
  npm run monitoring:setup -- --apply
```

The script is safe to rerun: it skips policies and budgets with the same display
name. A Cloud Billing budget sends warnings; it is not a hard spending cap.

## Verification

1. Confirm both policies are enabled in Cloud Monitoring > Alerting.
2. Confirm notification delivery for every configured channel from the channel
   settings. Do not create a fake payment incident in production merely to test.
3. Check the next `reportOpenPaymentIncidents` scheduled execution in Cloud
   Logging after deployment.
4. Review open payment records daily using
   `docs/payment-monitoring-and-recovery.md` until all are resolved.
