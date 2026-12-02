# LinkZip Toss Payments pre-launch audit

- Audit date: 2026-08-19 (Asia/Seoul)
- Scope: product sales, donations, legacy one-time membership payments, membership billing, refunds, account deletion, seller payouts, callback UX, Firestore authority boundaries, recovery/monitoring, key separation
- Safety boundary: no deployment, production data mutation, live payment, live cancellation/refund, seller registration, or payout was performed

## Decision

**The audited local code has no known unresolved P0/P1 defect. Public launch remains blocked until the external checks in this report are completed.**

The production-local environment currently supplies Toss **test client keys**. The application now fails closed on `linkzip.kr`, so this cannot create a free paid entitlement, but an artifact built with the current local environment cannot accept production Toss payments. Live client/secret keys from the same merchant configuration, billing and payout contracts, deployed scheduler/index/rules state, and a small live payment/recovery/refund run have not been verified locally.

## Payment paths and authority

| Path | Browser input | Server authority | Provider operation | Local grant point |
| --- | --- | --- | --- | --- |
| Digital product sale | product, buyer fields, payment method | published product snapshot and server-created order | confirm by `paymentKey` | order becomes `PAID`; download token is minted only after exact callback/provider match |
| Donation | target, amount, donor fields | target eligibility, integer amount limits, server order | confirm by `paymentKey` | donation becomes `PAID` after exact provider match |
| Legacy membership payment | plan and callback values | plan price and authenticated owner order | confirm by `paymentKey` | user plan is updated in the paid transaction |
| Membership card registration/initial charge | `authKey`, `customerKey`, plan | authenticated UID/customer mapping and server plan price | issue billing key, then charge | subscription/user become active only after matching `DONE` response |
| Scheduled membership charge | none | due subscription, lease, stored encrypted billing key and plan | billing-key charge with stable attempt/idempotency data | attempt/order become paid and next date advances transactionally |
| Refund | order and requested amount | site-admin claim, status, remaining amount, payment kind, payout lock | Toss cancel with per-request idempotency key | refund total/status update only after matching cancellation data |
| Seller payout | requested amount | authenticated seller, approved state, available ledger | Toss payout with idempotency key | ledger moves through requesting/provider states; webhook can correlate by local reference |

Financial documents are written by Admin SDK Functions. Firestore client rules do not permit clients to directly set authoritative payment, billing, incident, or payout state. Public callbacks are treated as untrusted input even when they contain a valid-looking order number.

## State transitions verified

| Aggregate | Allowed main transitions | Recovery/terminal rule |
| --- | --- | --- |
| Toss order | `READY → CONFIRMING → PAID` | definite provider rejection may return to `READY`; timeout, 429, ambiguous provider codes and 5xx stay `CONFIRMING` for reconciliation |
| Bank-transfer order | `WAITING_DEPOSIT → DEPOSIT_REPORTED → PAID` or cancellation/expiry | server/admin transition guards prevent returning a finalized order to paid |
| Refund | `PAID/PARTIALLY_REFUNDED → REFUNDING → PARTIALLY_REFUNDED/REFUNDED` | concurrent refund is rejected; stale refund compares provider cancellation total before repair |
| Initial billing attempt | `PROCESSING → PAID` or definite `FAILED` | stale `PROCESSING` attempts are queried and activated only on exact order/amount/paymentKey/`DONE` match |
| Recurring billing | active due subscription + lease → paid next cycle; definite failure → `past_due` | deterministic cycle attempt prevents duplicate scheduler charge; retryable ambiguity keeps the attempt recoverable |
| Membership cancellation/refund | `active/past_due → cancel_at_period_end`; current full refund temporarily uses `refund_pending` | billing is locked, entitlement is downgraded on confirmed refund, provider billing-key deletion is finalized separately |
| Payout | eligible → `requesting → requested/in_progress → completed/failed` | transactional claim prevents two requests; refunds are blocked once payout processing starts |

## P0/P1 findings fixed

1. **Sandbox keys could be accepted on the public production origin.** Test keys are now loopback-only and `linkzip.kr`/`www.linkzip.kr` accept live keys only on both browser and server. Marketplace production additionally requires settlement enablement. The hard-coded fallback test client key was removed.
2. **A replayed paid callback could mint another digital download token.** Paid and in-flight callbacks must now supply the exact stored payment key and amount. A new confirmation begins only from `READY`.
3. **Provider success responses were not uniformly bound to all local fields.** Confirmation and reconciliation require matching order ID, integer amount, payment key, and provider `DONE` status.
4. **Ambiguous confirmation failures could unlock an order for another approval.** Timeout, 429, 5xx and ambiguous Toss outcomes retain the `CONFIRMING` lock and recovery key.
5. **Donation/billing refunds and reconciliation could use the wrong merchant secret.** Secret selection is now based on the stored payment kind and is consistent across confirmation, lookup and refund.
6. **An initial membership charge could succeed at Toss but remain locally `PROCESSING`.** A 15-minute scheduled reconciler now repairs attempts stale for 10 minutes after exact provider comparison.
7. **Account deletion could leave a recurring billing key and subscription behind.** Deletion stops the schedule, rejects an in-flight billing attempt, deletes active/pending provider billing keys, and aborts safely if provider deletion cannot be confirmed.
8. **Refund and payout could race.** Refunds are blocked after a payout starts; payout balance and ledger claim are rechecked in a Firestore transaction; early payout webhooks can correlate by the local reference ID.
9. **Membership refunds did not consistently revoke recurring access.** Only a full refund of the current membership order is automated; it locks billing, downgrades the user and schedules billing-key removal. Historical/partial cases require manual reconciliation.
10. **Sensitive callback parameters remained in browser history/address state.** Success pages remove payment/auth/customer callback parameters immediately after parsing while retaining harmless navigation state.
11. **Saved storefronts appeared dirty and blocked product registration.** The storefront comparison now includes seller verification state; the fixed flow passes on all four browser/device profiles.

## Regression evidence

- Frontend/domain tests: **103/103 passed**.
- Functions build and tests: **76/76 passed**.
- Playwright: **120/120 passed** across desktop Chromium, Android, iPhone and iPad profiles.
- Focused storefront regression: **16/16 passed**.
- Production TypeScript/Vite build: passed.
- Lint: exit 0 with pre-existing warnings; no lint error.
- `git diff --check`: passed.
- Root production dependency audit: **0 vulnerabilities**.
- Functions production dependency audit: **7 moderate** findings in the `uuid`/Google Storage/Firebase Admin transitive chain. npm's only complete automatic proposal force-downgrades `firebase-admin` to 10.3.0, so it was not applied.
- Secret scan: no `test_sk_`/`live_sk_`-shaped server secret in production assets or non-test payment source. Public test client keys are present in the locally built artifact because `.env.production.local` is configured for sandbox use; production-origin runtime checks reject them.

The regression suite covers amount/type/range validation, exact callback binding, repeat callbacks, conflicting payment keys, provider response mismatch, ambiguous outcome retention, reconciliation decisions, refund totals/idempotency locking, scheduler cycle/lease behavior, buyer/seller/admin boundaries, and browser callback handling. External Toss calls remain mocked in local automated tests.

## Launch blockers requiring external action

| Owner | Required action | Verification evidence | Blocks launch |
| --- | --- | --- | --- |
| Payments/infra | Put matching `live_ck_` client keys in the Hosting build environment and matching live secrets in Firebase Secret Manager for default, sales and billing roles. Do not reuse `.env.production.local`. | Deployed JS has no server secret; `linkzip.kr` checkout opens; server logs show the intended key role without logging values; Toss console MID/environment agree. | Yes |
| Payments/business | Confirm Toss production contracts for one-time card payments, billing, cancellation and seller payout/settlement; enable marketplace settlement only after approval. | Toss console screenshots/change record plus successful API smoke evidence for every enabled product. | Yes |
| Backend/infra | Deploy Functions, required Firestore indexes/rules and Hosting as one release; confirm both scheduled reconcilers and billing-key finalizer are active. | Scheduler execution logs, no index errors, and open incident/alert queries after a forced sandbox interruption. | Yes |
| QA + payments | In production with an approved small amount, run payment success, tampered amount rejection, duplicate callback, browser close after provider success, full/partial refund, current membership refund, billing renewal/cancel race and payout/refund exclusion. Reverse all test money safely. | Order/provider screenshots and correlation IDs with secrets/payment keys redacted; local/provider totals match. | Yes |
| Operations | Install payment mismatch/stale-operation alerts to at least two channels and rehearse the reconciliation runbook with two-person review. | Delivered alert, incident record, documented recovery time and resolved record. | Yes |
| Legal/privacy | Confirm commerce disclosures, refund terms, seller/customer data retention, and what financial records remain after account deletion. | Counsel/owner approval and published policy version matching implementation. | Yes for paid public launch |
| Dependency owner | Track the moderate transitive `uuid` advisory and upgrade Firebase/Google dependencies when a non-breaking patched graph is available. | `npm --prefix functions audit --omit=dev` is clean or a documented risk acceptance exists. | Risk acceptance required |

## Production smoke stop conditions

Stop the release immediately if any live request uses a test key, a callback/provider field differs from its stored order, a stale operation cannot be reconciled, a refund is allowed after payout starts, a deleted account retains an active provider billing key, an alert does not reach an operator, or a production payment lacks an auditable local/provider correlation.

## Operator references

- Recovery behavior and exact fields: `docs/payment-monitoring-and-recovery.md`
- Environment setup: `.env.example` and `functions/README.md`
- Previous whole-site readiness context: `docs/release-readiness-audit-2026-08-03.md`

