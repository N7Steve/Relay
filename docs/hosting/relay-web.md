# Relay web (Angular), the official interface

Relay web, built with Angular in [`web/`](../../web), is the **official Relay
app** since 1 December 2026 and takes the main port. Classic Relay (Rails views)
is **deprecated**: it stays on its own port only for what Relay web does not
cover yet (SSO, passkeys and a few settings), shows a notice linking to Relay web
on every signed-in page, and will be retired. New interface work goes to `web/`.
Both run on the **same server, database and session**:

| Interface              | TrueNAS URL              | Served by                          |
| ---------------------- | ------------------------ | ---------------------------------- |
| Relay web (official)   | `http://TRUENAS-IP:3002` | `WebFrontend` + `web/dist/browser` |
| Classic (deprecated)   | `http://TRUENAS-IP:3003` | Rails views                        |

## How it is served

- The image builds `web/` in its `web-build` stage and copies the result to
  `/rails/web/dist/browser`. No extra container or proxy is involved.
- The TrueNAS YAML publishes host ports 3002 and 3003 to the same container port.
  [`WebFrontend`](../../app/middleware/web_frontend.rb) recognises requests whose
  `Host` port is `RELAY_WEB_PORT` (default 3002) and serves the Angular build:
  hashed bundles are cached permanently, every client route gets `index.html`.
  `/api`, `/up`, `/rails`, `/oauth`, `/auth`, `/cable`, `/mcp`, `/sidekiq`, `/.well-known`,
  `/android/relay.apk`, `/reports/export_transactions.csv` (the Google
  Sheets feed), `/email_confirmation/new` and the Enable Banking and Google
  Drive authorization callbacks still reach Rails on that port, so the Android
  app, sheets and provider redirects registered with port 3002 keep working.
  The classic port (`RELAY_CLASSIC_PORT`, 3003) never sees the web app.
- In production every other port serves Relay web too, so a reverse proxy or
  tunnel whose `Host` port is 80/443 (the Cloudflare tunnel of
  `relay.n7core.com` → `192.168.1.200:3002`) shows Relay web. Classic Relay is
  only reachable on the LAN port 3003. In development and tests other ports
  reach Rails unchanged.
- Relay web links to classic pages through `web/src/app/core/classic.ts`
  (`CLASSIC_PORT`, 3003).
- `RELAY_WEB_ROOT` overrides the build folder. Without an `index.html` the
  middleware does nothing.
- The updater adds the `3003:3000` (classic) mapping to installations created
  from an earlier YAML ([TrueNAS](truenas.md)).
- Before 1 December 2026 the ports were the other way round (classic on 3002,
  Relay web on 3003); browser preferences stored per origin (theme, rail) start
  fresh on the new port.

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
- Sign-up (`/api/v1/web_registration`), password reset
  (`/api/v1/web_password_reset`), invitation acceptance
  (`/api/v1/web_invitations/:token`), email change (`/api/v1/email_change`)
  and member removal (`/api/v1/family_members/:id`) follow the classic rules,
  with CSRF and Rack::Attack limits on every pre-login write. The web pages
  use the classic paths (`/registration/new`, `/password_reset/new|edit`,
  `/invitations/:token/accept`), so emailed links work on either port.
- Custom MCP instructions (`/api/v1/mcp_instructions`, Ajustes · Preferencias ·
  MCP) are read and saved only with the browser session: API keys and OAuth
  tokens, the agents those instructions steer, get 403.
- SSO and passkeys stay in deprecated classic Relay (3003) for now; after
  signing in there, the web app is already signed in.

## Development

Iterate against the local Docker app with demo data; no image build or release
is needed to see a change:

```powershell
.\bin\app-docker.ps1 start -NoBrowser   # Rails + Sidekiq on http://localhost:3002
.\bin\app-docker.ps1 seed-web           # demo family (re-run to reset it)
cd web
npm ci
npm start          # http://localhost:4200, hot reload, /api proxied to :3002 (classic links: :3003)
npm test           # Vitest unit tests
npm run build      # production build in web/dist/browser
```

Sign in with `demo@relay.local` / `RelayDemo2026!` (super admin with
accounts of every type, a shared household account, scheduled payments and
two more members whose accounts appear under Familia). The seed lives in
[`script/dev/relay_web_seed.rb`](../../script/dev/relay_web_seed.rb), refuses to
run outside development and only replaces its own demo family. After Rails
changes, `start` again rebuilds the local app; Angular changes need nothing.

`npm run assets` copies the logo, favicons, Geist fonts and the Relay palette
from the Rails app and generates the Lucide icon subset
(`tools/icons.mjs`: interface icons plus every `Category.icon_codes` icon);
the copies are ignored by Git. Design tokens come from
`design/tokens/relay.tokens.json`: run `npm run tokens` after changing them;
the build fails while `web/src/styles/tokens.css` is stale.

## Migration phases

0. Shared session, shell, theme, home (net worth) and accounts, deployed on 3003
   (the main port 3002 since Relay web became the official app).
1. Account detail (balance chart from `/api/v1/balances`) and transactions:
   search, filters, infinite scroll, create, edit (only the `editable_fields`
   the API returns) and delete. Uses the existing `/api/v1` endpoints unchanged.
2. Agenda (confirm/skip occurrences) and reports (12-month income/expenses,
   categories, net worth), on the existing `/api/v1/actions/*` operations.
   Budgets and goals were dropped from Relay web; they stay in classic Relay.
3. Investments (report and current holdings), loans (read-only contract:
   summary, next instalment, rate revisions, schedule), rules and imports
   (lists), household report (accounts flagged `household` in `/api/v1/accounts`)
   and settings (profile, theme, preview features, security status).

Bank evidence (Ajustes › Evidencia bancaria, `/bank-evidence/:id`, and the
«Evidencia bancaria» entry of an account's menu) browses and feeds the original
bank movements kept apart from the ledger; see [bank evidence](../api/bank-evidence.md).

Conocimiento (`/knowledge`, in the rail) manages the semantic knowledge that
assistants read; an account's menu opens «Consolidación y revisión» (consolidation
points, review points and the corrections since), and a proposal's review shows
its balance verification. See [supervised curation](../api/curation.md).

Write operations in `/api/v1/actions` require an `idempotency_key`; the web
client's `Api.write` adds a fresh one per user action (reads must not send it).
Loan pages edit the contract (rate periods, revisions, prepayments) through
the loan endpoints, which write via `Loan::ContractWrites`; the loan account's
movements are never edited by hand.

Then the classic layout itself: the icon rail and the resizable accounts panel
(groups by type with totals, the 30-day change from `include_sparkline`, and
the Family section from `family_managed`), the account page (chart with period
picker and trend, activity feed with daily closing balances, holdings and loan
tabs) and the right-hand transaction drawer that saves each field as it
changes. Navigation lives in `web/src/app/layout/nav.ts`.

## Transaction filters and CSV export

Transactions, the account activity feed and the CSV export in settings share
one filter component (`web/src/app/shared/transaction-filters.ts`, model in
`core/transaction-filters.ts`): search, dates (presets or a custom range),
type (expense, income, transfer), amount size, categories (a parent includes
its subcategories, plus «Sin categoría»), tags, merchants and accounts, all
combinable. They map to `GET /api/v1/transactions` (`types[]`,
`category_ids[]` with `uncategorized`, `min_absolute_amount`,
`max_absolute_amount`, `tag_ids[]`, `merchant_ids[]`, `account_ids[]`).

On the transactions page the filters live in the URL (`?merchant=…&tag=…&type=expense&from=…&to=…&min=…&max=…&q=…`),
so Informes links each merchant and tag row to its movements in that period.
The CSV is built in the browser from the same query (semicolon and decimal
comma for Spanish Excel, or the standard format). Google Drive exports are not
offered in Relay web.

## Sections beyond the classic parity

- **Transactions**: multi-select with a bulk bar (category, merchant, tags,
  edit, delete with preview), attachments in the drawer, and native dialogs
  for split, transfer match (`get_transfer_match_candidates`), scheduling from
  a movement and converting to a trade.
- **Home**: one wide column unless there is real room; net worth from one month
  to all time with a gridded chart (amounts and dates on the axes, shared by
  every balance chart); upcoming items with their merchant, category or
  transfer icon; recent activity limited to real income and expenses.
- **Reports**: personal income, expenses and savings never include household
  accounts; the breakdown adds «Gastos del hogar» (the user's share by
  category). Investment figures include managed portfolios. Merchant and tag
  rows link to their movements.
- **Household**: joint net worth with the home chart's periods (1M to «Todo»),
  the accumulated common fund per member (pending or ahead), a monthly
  contributions chart, compensations only when the month has any, categories in
  the reports style and a mortgage card (amortised ring, next instalment split,
  rate and next revision, remaining term). See [households](../llm-guides/households.md).
- **Settings**: Google Drive is not offered; CSV export uses the transaction
  filters; the automatic transfer matcher switch (off by default) and the
  Android APK download live in «Conexiones y sistema». Themes: Claro, Oscuro,
  Relay, Ilos, Grafito, and the dark gradient palettes Aurora, Ocaso, Malva,
  Medianoche (near-black Relay), Abisal (deep-sea Ilos), Boreal (green aurora
  with a pink fringe) and Nebulosa (indigo night)
  (`web/src/styles/themes.css`; retired Laguna and Duna read as Aurora and
  Ocaso; classic paints the web-only ones with its dark mode). Ajustes ›
  Preferencias › Interfaz can reduce the section rail to icons only (stored
  in this browser).
