# Relay web (Angular) next to classic Relay

Relay web is the new interface, built with Angular in [`web/`](../../web). It is
being migrated section by section while classic Relay (Rails views) keeps working.
Both run on the **same server, database and session**:

| Interface   | TrueNAS URL                  | Served by                         |
| ----------- | ---------------------------- | --------------------------------- |
| Classic     | `http://TRUENAS-IP:3002`     | Rails views                       |
| Relay web   | `http://TRUENAS-IP:3003`     | `WebFrontend` + `web/dist/browser` |

## How it is served

- The image builds `web/` in its `web-build` stage and copies the result to
  `/rails/web/dist/browser`. No extra container or proxy is involved.
- The TrueNAS YAML publishes host ports 3002 and 3003 to the same container port.
  [`WebFrontend`](../../app/middleware/web_frontend.rb) recognises requests whose
  `Host` port is `RELAY_WEB_PORT` (default 3003) and serves the Angular build:
  hashed bundles are cached permanently, every client route gets `index.html`.
  `/api`, `/up`, `/rails`, `/oauth`, `/auth`, `/cable` and `/.well-known` still
  reach Rails on that port. Other ports never see the web app.
- `RELAY_WEB_ROOT` overrides the build folder. Without an `index.html` the
  middleware does nothing.
- The updater adds the `3003:3000` mapping to installations created from an
  earlier YAML ([TrueNAS](truenas.md)).

## Authentication

The web app uses the classic signed `session_token` cookie. Cookies ignore the
port, so signing in or out on 3002 or 3003 applies to both.

- `GET /api/v1/web_session` returns the CSRF token and, when signed in, the user
  and family. `POST /api/v1/web_session` signs in with email and password
  (same local-login policy and Rack::Attack limits as `/sessions`);
  `POST /api/v1/web_session/mfa` finishes MFA; `DELETE` signs out.
- Every `/api/v1` endpoint accepts the session cookie when no `Authorization` or
  `X-Api-Key` header is present. It acts with the user's web permissions
  (`read_write`). Writes need the `X-CSRF-Token` header with the session's
  token, checked by Rails' forgery protection (origin included). Jobs launched
  this way keep delegated authority while that session exists.
- SSO and passkeys stay in classic Relay for now; after signing in there, the
  web app is already signed in.

## Development

```powershell
cd web
npm ci
npm start          # http://localhost:4200, proxying /api to Rails on :3000
npm test           # Vitest unit tests
npm run build      # production build in web/dist/browser
```

`npm run assets` copies the logo, favicons, Geist fonts and the Relay palette
from the Rails app (ignored by Git). Design tokens come from
`design/tokens/relay.tokens.json`: run `npm run tokens` after changing them;
the build fails while `web/src/styles/tokens.css` is stale.

## Migration phases

0. Shared session, shell, theme, home (net worth) and accounts, deployed on 3003.
1. Account detail (balance chart from `/api/v1/balances`) and transactions:
   search, filters, infinite scroll, create, edit (only the `editable_fields`
   the API returns) and delete. Uses the existing `/api/v1` endpoints unchanged.
2. Agenda (confirm/skip occurrences), budgets (summary and per-category
   amounts, editable), goals (progress; preview users) and reports (12-month
   income/expenses, categories, net worth). Built on the existing
   `/api/v1/actions/*` operations; creating or editing schedules and goals still
   opens classic Relay.
3. Investments (report and current holdings), loans (read-only contract:
   summary, next instalment, rate revisions, schedule), rules and imports
   (lists), household report (accounts flagged `household` in `/api/v1/accounts`)
   and settings (profile, theme, preview features, security status).

Write operations in `/api/v1/actions` require an `idempotency_key`; the web
client's `Api.write` adds a fresh one per user action (reads must not send it).
Loans stay read-only here: contract changes are made in
`Loan::ContractWrites`, never from the interface.

Sections not rebuilt yet are listed in `web/src/app/layout/nav.ts` with
`ready: false`; they show a page that opens the same section in classic Relay.
