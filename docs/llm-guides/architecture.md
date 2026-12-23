# Architecture and development conventions

Read the relevant models and [schema](../../db/schema.rb) before changing domain
behavior. Relay runs exclusively as a self-hosted installation; legacy
`SELF_HOSTED`/`SELF_HOSTING_ENABLED` values cannot select a commercial mode.
See [phase 4](../migration/pruning-phase-4.md) and
[application configuration](../../config/application.rb).
Provider availability can differ between installations.

## Design conventions

- Push built-in Rails functionality before adding dependencies. A new dependency
  needs a strong technical or business reason; favor established, reliable tools.
- Keep controllers thin and business logic in `app/models/`, organized with POROs
  and concerns rather than introducing service-object directories. A concern may
  serve one model, but organize it around a model trait rather than merely moving
  code elsewhere. Prefer `account.balance_series` to `AccountSeries.new(account).call`.
- Optimize for clear object design and readability. Focus performance work on
  critical paths and shared surfaces: avoid N+1 queries and loading large payloads
  in global layouts; use indexes, eager loading, background jobs and caching where
  they address a real cost.
- Put simple constraints such as null checks and uniqueness in the database.
  ActiveRecord may mirror them for form error handling; prefer client-side form
  validation where possible. Keep complex validation and business logic in Ruby.
- Use semantic HTML and Hotwire, server-side formatting and URL state. Detailed
  component, Turbo, Stimulus and design-system rules are in [UI guidance](ui.md).

## Families, users and currencies

[Family](../../app/models/family.rb) owns financial accounts, users and many preferences.
Historical instance billing rows remain in the schema without commercial behavior. [User](../../app/models/user.rb) belongs to a family;
[Session](../../app/models/session.rb) belongs to a user. Roles include guest,
member, admin and super admin. Accounts also have an optional user owner and
sharing rules, so family membership alone does not describe every user's access.
Use [Current.user and Current.family](../../app/models/current.rb), and the existing
account-access scopes for the surface being changed.

Active super admins also manage the rest of their family's accounts through the
Family section (`Account.family_managed_by`). Those accounts stay outside every
personal scope (`accessible_by`, `writable_by`, `included_in_finances_for`), so
they never reach the manager's reports, budgets, agenda or lists. Authorize a
single-record lookup with `reachable_by`/`Current.reachable_entries`; never use
those to build a list or total. `Api::Access` includes them for MCP operations.

An [Account](../../app/models/account.rb) has its own balance and currency.
[Entries](../../app/models/entry.rb), [balances](../../app/models/balance.rb) and
[holdings](../../app/models/holding.rb) also retain currencies. The family's
preferred currency is used to normalize reports; it does not mean every stored
amount is already in that currency. [Money](../../lib/money.rb) handles monetary
operations and formatting, with [ExchangeRate](../../app/models/exchange_rate.rb)
supplying stored dated conversion rates. Relay has no exchange rate or security
price provider since pruning phase 9A: rates and prices come from stored rows,
trade and holding prices and backups. Missing data fails explicitly.

## Accounts, balances and entries

Account uses a delegated `accountable` type. The supported types are defined in
[Accountable](../../app/models/concerns/accountable.rb): asset types `Depository`,
`Investment`, `Crypto`, `Property`, `Vehicle`, `OtherAsset`; liability types
`CreditCard`, `Loan`, `OtherLiability`.

A daily balance records what an asset is worth or what is owed on a liability.
For a depository account this is cash; for an investment account it includes cash
and holdings value. A holding records an account's quantity and price of a
[Security](../../app/models/security.rb) on a date. [Balance::Materializer](../../app/models/balance/materializer.rb)
materializes holdings through [Holding::Materializer](../../app/models/holding/materializer.rb)
before calculating balance history.

Entry delegates to one of the three [Entryable types](../../app/models/entryable.rb),
with a date, amount and currency:

- [Valuation](../../app/models/valuation.rb) is an absolute account value or debt
  at a date, not an income or expense.
- [Transaction](../../app/models/transaction.rb) changes the account balance and
  can have a category, merchant and tags; rules can enrich or classify it.
- [Trade](../../app/models/trade.rb) represents a security movement with quantity
  and price, including buys and sells.

For cash movements, **negative entry amounts are inflows; positive amounts are
outflows**. A negative checking transaction increases cash; a negative credit-card
transaction is a payment that reduces debt. A sale's negative entry amount
increases investment-account cash. Do not apply movement signs to an absolute
valuation or confuse cash direction with asset/liability balance direction.

## Transfers

[Transfer](../../app/models/transfer.rb) pairs an inflow and outflow transaction
between different accounts in the same family. Same-currency amounts must be equal
and opposite. [Family::AutoTransferMatchable](../../app/models/family/auto_transfer_matchable.rb)
normally searches a four-day window and also supports cross-currency candidates
using dated exchange rates and a tolerance. Confirmed transfers permit a
thirty-day date difference; do not assume every transfer is a same-currency,
four-day match.

Automatic transfer matching after account or family sync is off by default.
Admins turn it on with the instance setting `auto_transfer_match_enabled`
(Relay web: Ajustes › Conexiones y sistema). `RELAY_AUTO_TRANSFER_MATCH_ENABLED`,
when set, overrides that setting for the installation.
Both accounts must have matching enabled and share an active user with write access to both.
Manual matching remains available. A user with write access to either account
can dismiss a pending match without fees. Confirming a match requires write
access to both accounts.

The destination determines the outflow's kind: loan payment, credit-card payment,
investment contribution or ordinary funds movement. In [Transaction's budget
classification](../../app/models/transaction.rb), funds movement and credit-card
payments and investment contributions are excluded, while loan payments count as
expenses. Preserve these distinctions rather than treating every transfer as
excluded from income/expense reporting.

Statistical behavior belongs to `forecast_behavior`, independently of kind.
Use `Transaction.budget_reportable` (or its shared SQL fragment in aggregate
queries) for budget eligibility: exceptional movements remain excluded even
when their kind is standard or a transfer. Historical `one_time` inputs retain
their meaning through the legacy adapter and backup readers.

See the [financial effects matrix](financial-effects.md) for current balance,
report and forecast rules. Entry selection for balances and forecast history is
shared through `eligible_for_balance` and `eligible_for_forecast_history`;
callers must retain their authorized account scope.

IncomeStatement, transaction search, investment aggregates, cost basis and
balance/gains series reject missing foreign rates with `Money::ConversionError`
before returning a converted total. Only same-currency amounts use unity.
`FinancialConversion` shares SQL rate/detection/validation fragments; do not
silently restore a parity fallback. CSV exports retain original currency/amount.

Investment creation offers brokerage, managed portfolio, pension and other.
Historical subtypes remain readable/editable. Tax treatment and tracking mode
are independent nullable attributes with legacy fallbacks. Changing subtype or
tracking must never destroy trades, holdings or performance history.

Entry.import_protected is independent of analytical exclusion. NULL retains
historical exclusion protection until normalized; new exclusions alone do not
protect a row. Explicit unlock clears import/user/field protections while split
structure remains protected in the provider adapter. Complete snapshots v2
preserve these attributes and restore v1 exclusion protection compatibly.

Account financial treatment has canonical nullable columns. Historical bank
posting status and provider flags are retained for backups and settlement
matching only; they never exclude entries from financial calculations. See [persistence stages](../migration/financial-domain-stages.md)
for the prepared additive migration, isolated inventory and deferred integrity.

## Ingestion and background work

Provider connections such as [EnableBankingItem](../../app/models/enable_banking_item.rb) hold
connection metadata and provider account payloads; processors normalize them into
internal accounts and entries through [Account::ProviderImportAdapter](../../app/models/account/provider_import_adapter.rb).
[AccountProvider](../../app/models/account_provider.rb) connects accounts to
provider records. [Import](../../app/models/import.rb) supports manual import
sessions, including CSV mapping and transformations. Enable Banking is the only
account connector. Phase 10 removes retired connector models and tables,
including FinanceKit. Existing balances, authoritative holdings and managed
portfolio performance become local financial data without a retired connection.

`Provider::Factory` resolves Enable Banking explicitly at call time, without file
discovery, adapter self-registration or a mutable registry. Generators do not
enable additional connectors.

[Syncable](../../app/models/concerns/syncable.rb) schedules background syncs and
[Sync](../../app/models/sync.rb) records their state, hierarchy and errors.
[Account::Syncer](../../app/models/account/syncer.rb) delegates to the local
[Account::Recalculator](../../app/models/account/recalculator.rb): materialization
is transactional, uses reverse history for linked or previously linked accounts
and forward history for other manual accounts, and applies retained local
balance observations. It does not
fetch market data. Missing prices/FX preserve previous balances and fail explicitly.
Transfer matching after sync also runs without outbound market lookups.
[Family::Syncer](../../app/models/family/syncer.rb) schedules all eligible Syncable
`*_items` associations plus manual accounts, then matches transfers and applies
active rules. With bank access disabled, it recalculates all accounts without
scheduling connector items. Entry-changing workflows call `Entry#sync_account_later`; inspect
the calling workflow rather than assuming every save schedules a full sync.

[AutoSync](../../app/controllers/concerns/auto_sync.rb) can request a family sync
on login once per date when the family enables it and has active accounts.
[AutoSyncScheduler](../../app/services/auto_sync_scheduler.rb) and the
[Sidekiq schedule](../../config/schedule.yml) handle scheduled work. Sidekiq also
runs [SyncJob](../../app/jobs/sync_job.rb) and [ImportJob](../../app/jobs/import_job.rb).

[ExternalAccess](../../app/models/external_access.rb) controls bank sync, property
valuations, external logos and Google Drive independently. New settings default
off; credentials do not activate access. AI is retired in phase 6; historical
preferences cannot enable it. Market data acquisition is retired in phase 9A:
serialized market jobs finish without effects and worker startup removes their
persisted cron. See the [phase 2 transition](../migration/pruning-phase-2.md)
before deploying existing installations, especially those using Drive/Brandfetch,
and [phase 9](../migration/pruning-phase-9.md) for market data, FinanceKit and
local-only Active Storage.

MCP, external assistant transport and integrated AI were removed in phases 5–6.
OAuth, API keys and native authentication remain. Phase 10 drops conversations,
tool calls, AI usage and preferences; retained documents, originals and import
history remain part of the supported financial product.
The new Relay MCP project (approved 21 October 2026) starts with an API capability
inventory and shared `Api::Access`/`Api::Input` contracts; `/api/v1/context` exposes
identity and effective capabilities without secrets. Phases 2–3 add opt-in MCP,
resource-bound OAuth and shared `Api::DailyOperations` for everyday actions.
Phases 4–5 extend those operations through `Api::ReportingOperations` and
`Api::PlanningOperations`, reusing native reporting, budget, Agenda and Goals
engines. See the [reporting and planning contract](../api/reporting-planning.md).
Phases 6–7 add `Api::InvestmentOperations` and `Api::ProcessOperations` for
native investment/reconciliation, typed rules, imports, originals and backups.
Actor-bound uploads and authorized downloads use separate API/MCP binary
channels. See the [investment and process contract](../api/investment-processes.md).
Phases 8–9 add explicit actor/family/instance administration, native consent
handoffs, delegated integration jobs with authority rechecks, and a checked
coverage manifest. See [integration and administration](../api/integrations-administration.md)
and [release/deployment verification](../api/mcp-release.md). Code parity does
not certify a production proxy, TLS endpoint or a client's human-presence flow.
MCP writes now stage `Mcp::ChangeSet` proposals. Only authenticated web approval
in Settings → Pending changes queues `Mcp::ApplyChangeSetJob`; no MCP operation
can approve itself. The worker uses recorded web approval and fresh actor and
account authorization. REST keeps immediate writes. See [pending change contract](../api/mcp-pending-changes.md)
for dependent references, review digests, per-operation commits and stopped batches.
MCP optionally accepts Authentik JWTs through an explicit issuer/subject-to-user
binding and a local scope ceiling, without web SSO/JIT or role mappings. Proposals
retain verified connection metadata for review notices and connection renewal.
See [Authentik OAuth](../api/mcp-authentik.md) for the opt-in configuration and
the explicit Client-ID-audience compatibility profile's RFC 8707 limitation.
See the [MCP contract](../api/mcp.md), [roadmap](../research/relay-api-mcp-roadmap.md) and
[access matrix](../research/relay-api-capability-matrix.md). Account token scopes
do not override ownership/share permissions. Family-wide API imports, provider
metadata and sync initiation require a family administrator; direct account
writes still require owner/full_control, regardless of admin role. Keep these
boundaries when adding API or MCP operations.
Phase 11 removed the consumers of serialized pre-pruning jobs. Insights use deterministic
localized templates. Brandfetch logos are controlled by the instance preference;
`RELAY_EXTERNAL_LOGOS_ENABLED` no longer overrides it. Other external capability
environment overrides retain their existing behavior.
See [phase 6](../migration/pruning-phase-6.md).

Bills detection and scheduling are retired in phase 8. Agenda's
`ScheduledPayment`/`ScheduledPaymentEntry` own planned payments. Phase 10 drops
the six recurring Bills tables and their models, plus exclusive Bills insights.
Serialized Bills jobs finish without effects; worker startup removes their
persisted cron. Old backups report discarded Bills data without converting it
to Agenda. See [phase 10](../migration/pruning-phase-10.md).

Remote monitoring and LLM evaluation runtime were removed in pruning phase 3.
`LocalDiagnostics` records failures through Rails logs and `DebugLogEntry.capture`.
Legacy telemetry variables do not activate SDKs. Phase 10 removes the historical
evaluation tables; the application no longer executes evaluation tasks.

## Bank evidence

[Bank evidence](../api/bank-evidence.md) (`app/models/bank_evidence/`) keeps the
original movements a bank reported as cumulative, immutable, deduplicated
history with provenance. A source may be linked to one account, which only
decides who can read and feed it, and optionally to one `EnableBankingAccount`
(`on_delete: nullify`). Enable Banking acts exclusively as a bank evidence
provider: it never creates Relay accounts, never changes or conditions entries,
balances, valuations or reports, and stores no correspondence with entries: do
not add foreign keys from evidence to entries, matching state or ledger side
effects. Reconciliation stays an external activity (user or agent) with the
existing tools. Ingestion is all or nothing; identity keys and content digests
are deterministic; deleting or unlinking the account or disconnecting Enable
Banking keeps all acquired evidence.

## Supervised curation

[Supervised curation](../api/curation.md) lets agents learn from the user's
audits. `KnowledgeEntry` holds each user's own semantic knowledge (validated
conventions or hypotheses; global means all of that user's accounts), separate
from the generic, user-agnostic MCP operating instructions. Never seed personal
knowledge from migrations or code. `Account::ReviewPoint` and `Account::Consolidation` store an
`Account::CurationSnapshot` of curated fields to report later corrections and
retroactive changes. Each consolidation certifies the whole history up to its
date (`Account::CertifiedSnapshot`); the latest declared is the only one compared
with the ledger, and never inherits the state of earlier ones. An applied MCP proposal captures review points itself for
the accounts whose `Account::CurationState` token changed; the superseded point
keeps the user's unanalyzed corrections as they stood before the proposal
(`mcp_change_sets.curation_baseline`) until an agent reports them reviewed; consolidations are accepted only when Relay's recalculated
balance matches and never block edits. `ProposalVerification` rehearses
operations through `Api::DailyOperations` inside an always-rolled-back
transaction and measures balances with `Account::BalanceProbe` (native
`Account::Recalculator`). A verified MCP proposal stores `Account::LedgerState`
tokens and refuses to apply over a changed ledger. None of it depends on bank
evidence or connections; do not link it to evidence records.

## Provider interfaces and APIs

Enable Banking is the only account provider; its client lives in
[Provider::EnableBanking](../../app/models/provider/enable_banking.rb).
[Provider::Registry](../../app/models/provider/registry.rb) only resolves the
GitHub release-notes client. Property valuation providers (RentCast/Realie) were
removed in pruning phase 12. One-off integrations expose concrete methods; do not
reintroduce a provider-concept registry without a second real provider.

Concept providers inherit from [Provider](../../app/models/provider.rb) and use
`with_provider_response` to return `Provider::Response` (`success?`, `data`,
`error`). Raise when valid data cannot be produced inside that wrapper; it
converts failures into the response contract. See [provider guidance](providers.md)
for details.

Web interaction uses Turbo/Stimulus with server-rendered views. External
`/api/v1` endpoints support separate Doorkeeper OAuth and `X-Api-Key`
authentication; API keys are opaque keys, not JWTs. The [API base controller](../../app/controllers/api/v1/base_controller.rb)
sets current context, skips session CSRF checks and applies API-key rate limits.
Preserve the existing authentication, scope and strong-parameter behavior. Follow
the [API consistency guide](api-endpoint-consistency.md) for behavioral tests and
documentation-only rswag specs; its API-key convention does not remove runtime
OAuth support.

## Estado bancario de movimientos retirado (28 octubre 2026)

Relay no ofrece estado bancario pendiente. Todos los movimientos existentes
participan en saldos, informes y previsiones con sus exclusiones habituales,
aunque conserven `posting_status` o flags históricos en `extra`. El MCP y la
API compartida rechazan `posting_status`; se retira `syncs_include_pending`.
Enable Banking solicita solo BOOK y descarta autorizaciones PDNG. Los metadatos
históricos se conservan para restauraciones
y reconciliación de duplicados, sin excluir movimientos por estado bancario.
No se altera la confirmación de Agenda, transferencias ni propuestas MCP.
