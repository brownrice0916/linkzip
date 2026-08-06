# Firebase App Check rollout

The web client initializes Firebase App Check with reCAPTCHA Enterprise when
`VITE_FIREBASE_APP_CHECK_SITE_KEY` is present. Public callable functions can
enforce valid tokens when `ENFORCE_APP_CHECK=true` is set for Functions.

## Safe rollout

1. Create a reCAPTCHA Enterprise website key for `linkzip.kr`,
   `www.linkzip.kr`, and the preview domains that should be allowed.
2. Register that key for the web app in Firebase App Check.
3. Set `VITE_FIREBASE_APP_CHECK_SITE_KEY` in the production frontend build and
   deploy it while Functions enforcement is still disabled.
4. Check App Check metrics for valid-token traffic from login, public profile,
   guestbook, anonymous-message, customer-form, and analytics calls.
5. Set `ENFORCE_APP_CHECK=true` in the Functions runtime and deploy Functions.
6. Enable App Check enforcement for Firestore and Storage in the Firebase
   console only after authenticated admin and upload flows have been tested.

Keep rate limits enabled after enforcement. App Check proves that a request
came through the registered app; it does not replace per-IP throttling or input
validation.
