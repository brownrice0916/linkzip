# Dependency security review — 2026-08-03

## Safe updates applied

- Firebase web SDK: 12.16.0 → 12.17.0
- React Router DOM: 7.18.1 → 7.18.2
- Vite: 8.1.5 → 8.2.0
- Firebase Functions SDK: 7.3.0 → 7.3.2
- Compatible patch/minor updates for React types, Vite React plugin, Lucide,
  oxlint, and PostCSS
- Playwright 1.62.1 added as a development-only E2E dependency

The frontend build, unit tests, Functions tests, and Playwright suite must be
run after every future dependency update.

## Remaining audit findings

`npm audit` reports two high findings in React Router for an RSC-mode action
CSRF issue. LinkZip uses a client-side `BrowserRouter` SPA and does not enable
React Server Components or RSC actions, so the affected execution path is not
present. npm currently proposes a forced downgrade to 7.11.0; that is not a
safe automated fix. Track the advisory and plan a tested upgrade when a fixed
compatible release is available. The accepted advisory is
`GHSA-qwww-vcr4-c8h2` and must be reviewed again if the app adopts an RSC
server, RSC actions, or a framework that enables them.

The Functions tree reports seven moderate transitive findings through
Firebase Admin / Google Cloud Storage (`uuid`, `teeny-request`, and
`retry-request`). The app does not call the affected UUID buffer API directly.
npm proposes major downgrades of Firebase Admin and Functions, which would be
higher risk than retaining the current patched SDKs. Recheck weekly and update
when upstream Firebase packages resolve the chain.

## Verification snapshot

- `npm audit`: 2 high findings, both from the same React Router RSC advisory
- `functions/npm audit`: 7 moderate findings in the Firebase/Google Cloud
  transitive dependency chain
- `npm audit fix --dry-run`: no compatible dependency changes available in
  either package tree
- The application imports `BrowserRouter`; it does not import an RSC router or
  server runtime
- Functions source does not import `uuid` or call its buffer-based v3/v5/v6
  APIs directly
- Frontend build and 58 unit tests pass
- Functions build and 54 tests pass
- Playwright passes all 10 desktop/mobile E2E cases
- Lint exits successfully; existing unused-code warnings remain unrelated to
  this dependency update

Local verification used Node 23 while deployed Functions target Node 22. CI or
release verification should continue to run Functions tests on Node 22.

Do not run `npm audit fix --force` on this repository.
