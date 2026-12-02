# LinkZip Firebase Functions

## CSP violation reports

`reportCspViolation` accepts legacy CSP reports and Reporting API batches at
`https://linkzip.kr/api/security/csp-report`. It strips URL credentials, query
strings, fragments, source samples, referrers, and raw IP addresses before
aggregating daily records in `cspViolationReports`. Configure Firestore TTL for
the `expiresAt` field on that collection. See `docs/csp-reporting.md` for the
rollout and enforcement checklist.

## Marketplace seller settlement gate

Private-beta seller types:

- `individual_creator`: may apply without a business registration number. LinkZip checkout is limited to digital files such as PDFs; physical goods require an external purchase URL until the seller converts to a business seller.
- `business`: may apply for digital and physical-product checkout after business, mail-order-sales, and payout-account review.

Individual creator approval is not a legal safe harbor for ongoing commercial sales. The application records acknowledgement that recurring or continuous profit-seeking sales require business registration and that the seller remains responsible for tax reporting, refunds, and disputes.

Store and profile-product Toss payments remain disabled until the payment contract supports platform/merchant settlement. Enable them only after Toss Payments confirms the contract and seller-by-seller settlement flow:

```text
platformSettings/payment.marketplaceSellerSettlementEnabled = true
```

Only localhost may create non-charging Toss sandbox orders while this flag is
off, and only when `TOSS_SALES_SECRET_KEY` is a `test_` key. Public production
origins require both an enabled settlement flag and a `live_` server key. Never
use `linkzip.kr` as a sandbox review origin: a sandbox approval could otherwise
grant a real download without collecting money. The frontend
`VITE_TOSS_CLIENT_KEY` must be the matching client key from the same key pair.

LinkZip verifies the creator's required seller information and bank-account ownership before opening the store. After the payout contract is enabled, each approved creator must also be registered as a Toss payout seller. Individual creators remain in `APPROVAL_REQUIRED` until they complete the Toss phone identity-verification flow; only `PARTIALLY_APPROVED` or `APPROVED` sellers can receive payouts.

The payout integration requires two dedicated Firebase secrets issued for the payout contract. Do not reuse browser keys or expose either value to the frontend.

```bash
npx --yes firebase-tools functions:secrets:set TOSS_PAYOUT_SECRET_KEY --project profilelinks-d81ec
npx --yes firebase-tools functions:secrets:set TOSS_PAYOUT_SECURITY_KEY --project profilelinks-d81ec
```

Register this signed webhook URL in the Toss developer console after deployment:

```text
https://linkzip.kr/api/toss/payouts/webhook
```

New Toss sales orders create a settlement ledger with a seven-day refund hold. Only the site-admin callable can request an order payout, and it checks the seller state and Toss available balance first. Full refunds cancel the payout; partial refunds move the ledger to `review_required` instead of paying automatically. Keep `platformSettings/payment.marketplaceSellerSettlementEnabled` off until the payout contract, secrets, webhook, and an end-to-end sandbox/live verification are complete.

## Meta Instagram webhook

The `metaInstagramWebhook` HTTPS function provides:

- Meta webhook GET challenge verification
- `X-Hub-Signature-256` validation for POST deliveries
- idempotent storage of signed events in `metaInstagramWebhookEvents`
- a 30-day `expiresAt` field for a Firestore TTL policy

Configure both secrets before the first deployment:

```bash
npx --yes firebase-tools functions:secrets:set META_WEBHOOK_VERIFY_TOKEN --project profilelinks-d81ec
npx --yes firebase-tools functions:secrets:set META_APP_SECRET --project profilelinks-d81ec
```

Build and test locally:

```bash
npm test --prefix functions
```

After deployment, Meta can use either the direct function URL:

```text
https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/metaInstagramWebhook
```

or the Hosting rewrite after both Functions and Hosting are deployed:

```text
https://linkzip.kr/api/meta/instagram/webhook
```

Enable a Firestore TTL policy for the `expiresAt` field on the
`metaInstagramWebhookEvents` collection before accepting production traffic.

## Instagram Login OAuth

Instagram connection callables accept `profileId` and verify that it belongs to
the authenticated user's saved workspaces. OAuth stores that profile in its
single-use state and returns to it after authorization. Connections and rules
are stored separately for each profile; legacy `instagramConnections/{uid}`
records remain attached only to `primary`, without a data migration. Monthly
DM usage is tracked separately for each profile using its owner's plan limits. Deploy the updated Instagram
functions together with the frontend so both sides use the same profile scope.

Keep the Meta app secret used for webhook signature validation separate from
the Instagram Login credentials. Copy the App ID and App Secret shown together
under **Instagram > API setup with Instagram login** into these secrets:

```bash
npx --yes firebase-tools functions:secrets:set META_INSTAGRAM_APP_ID --project profilelinks-d81ec
npx --yes firebase-tools functions:secrets:set META_INSTAGRAM_APP_SECRET --project profilelinks-d81ec
```

The valid OAuth redirect URI must match exactly:

```text
https://linkzip.kr/auth/instagram/callback
```


## Profile data isolation

`getProfileAnalytics`, `resetProfileAnalytics`, customer-data callables and Kakao
Alimtalk callables accept an owned `profileId`. Analytics events and customer
submissions carry `targetUsername`, which is resolved through the username index
to exactly one public profile before validating its blocks or social links.
Legacy analytics and collected customers belong only to `primary`. Secondary
analytics use `analytics/{uid}/profiles/{profileId}` and secondary customers use
`users/{uid}/profileData/{profileId}/collected_customer_data`. An empty secondary
namespace never falls back to the primary data. Resetting primary statistics
removes only its daily/link collections, leaving secondary namespaces intact.
The corresponding Kakao customer event trigger handles secondary profile forms;
paid-order notifications resolve the order's target profile before sending.
Legacy account-wide settings migrate to the private primary workspace only.
Login identity and membership still belong to the owning account.
