# Provider integration guidance

Read [architecture](architecture.md) for provider concepts and runtime registry
selection. Security prices and exchange rates have no providers since
[phase 9A](../migration/pruning-phase-9.md): they come from stored rows, trades,
holdings and backups only.

## External capability boundaries

Account connector runtime is limited to Enable Banking. The
[phase 7 record](../migration/pruning-phase-7.md) lists retired connectors and
their historical persistence contract; FinanceKit followed in
[phase 9F](../migration/pruning-phase-9.md). Brandfetch and Drive remain
independent; property valuations were removed in phase 12. Do not restore removed connectors through configuration,
generators, upstream merges or reflection.

The `reference_rates` capability fetches only published loan index series
(12-month Euribor from the ECB); see [loans](loans.md).

Financial provider requests require explicit installation-wide activation through
`ExternalAccess`. Check at the transport boundary so direct requests, existing
client instances and previously queued jobs also respect suspension. Faraday
connections use `ExternalAccess::RequestMiddleware` with `:bank_sync`,
`:google_drive` or `:reference_rates` as appropriate. HTTParty bank
clients prepend `Provider::ExternalRequestGuard` to their singleton class.
Other transports must check `ExternalAccess.require!` before opening a connection.

Keep account materialization and matching local. Do not reinstate provider calls
in `Account::Syncer` or convert linked accounts to manual when disabling access.
Keep cached financial data and explicit missing-data failures. The configuration
and deployment transition is documented in [phase 2](../migration/pruning-phase-2.md).

## Enable Banking feeds bank evidence only

Enable Banking is exclusively a provider for the independent [bank evidence](../api/bank-evidence.md)
layer. `EnableBankingItem::Importer` translates booked (`BOOK`) PSD2
transactions through `BankEvidence::EnableBankingFormat` and ingests them via
`BankEvidence::Source#ingest!` (channel `system`), respecting `ExternalAccess`
at the transport boundary. Enable Banking never creates Relay accounts, never
links `AccountProvider` records, and never writes entries, balances or
valuations. Disconnecting or detaching an Enable Banking account nullifies
`bank_evidence_sources.enable_banking_account_id` and preserves all acquired
history.

Transactions older than 90 days are requested only within
`EnableBankingItem::Importer::EXTENDED_HISTORY_WINDOW` of the session's
`authorized` time. Some ASPSPs (Bankinter) allow that history only right after
SCA, and a later request makes Enable Banking answer `401 EXPIRED_SESSION` and
expire the whole session. Afterwards a pending backfill falls back to the
incremental window and any start date is capped to the last 89 days. Do not
reintroduce scheduled requests from `sync_start_date` that ignore this window.

## Provider logos

A provider's logo comes from [`ProviderLogo`](../../app/components/provider_logo.rb): the
Brandfetch icon for the `domain` in its
[`Provider::Metadata::REGISTRY`](../../app/models/provider/metadata.rb) entry, falling back
to `logo_icon`, then `logo_text` initials on `logo_color`. Anything identifying a provider
renders `render ProviderLogo.new(provider_key: :<x>)` — the `_<x>_item` card on Accounts,
the Bank Sync cards and connection rows, and the connection rows in
`settings/providers/_<x>_panel` — rather than a hand-built badge or the first letter of a
connection name. A panel's setup form and instructions carry no logo.

Give each new provider a registry entry with a brand domain. A provider with no single
brand behind it may omit the domain and set `logo_icon` instead.
Institution logos are a separate concept and belong on accounts through
`Account#logo_url`, never on a provider.

## Support diagnostics

When a provider sync/import path encounters a recoverable error, suspicious partial
response or other support-relevant incident, prefer
[`DebugLogEntry.capture`](../../app/models/debug_log_entry.rb) over `Rails.logger.*`
so operators can inspect it in the super-admin `/settings/debug` UI.

- Include `category`, `level`, `message`, `source`, `provider_key` and useful
  structured `metadata`.
- Attach `family` and `account_provider` whenever available so support can filter
  and trace the affected connection. Account/user associations can add context.
- Reserve raw Rails logging for low-value local noise; incidents operators need
  to investigate belong in the debug log.

## Provider metadata and import protection

Enable Banking fetches booked and pending (PDNG) movements in one unfiltered
request (falling back to BOOK if the ASPSP refuses it). Pending ones become
provisional bank evidence (`pending: true`) that each complete sync replaces;
Relay has no posting status of its own and treats them as real. Historical
provider flags remain available solely for settlement matching and backups.
There is no bank posting status in financial reports or transaction inputs.
`Entry.import_protected` governs
independent import protection; analytical `excluded` is no longer its source for
new records. Historical NULL protection retains the previous promise until an
explicit unlock. Split structure, field locks and importer priorities remain.

`Transaction#extra`, FX metadata, transaction-name rule matching
and import reconciliation still read historical namespaces. Preserve those local
readers: removing a transport does not authorize changing existing amounts,
currencies, pending flags, locked fields or names. Cached IBKR historical balance
calculations and Indexa performance history remain local financial readers.

## Historical transaction naming

Historical Plaid rows may combine merchant and original bank description with
`" - "`. For `=` and `!=`, `Rule::ConditionFilter::TransactionName` rebuilds that
exact value from stored `extra["plaid"]["original_description"]`. Keep exact
comparison, user-modified/split protections, SQL escaping and family boundaries.
Do not replace it with prefix matching. The retired processor is unnecessary
for reading this persisted convention.

## Historical persistence and queued work

Phase 10 removed retired Item/Account classes and exclusive tables after their
persistence disposition was approved. Historical backup compatibility now lives
in `Family::Backup::DiscardPolicy` and its restoration translations, preserving
supported financial observations, holdings and performance history before
discarding retired records. Do not remove those translations or historical
transaction metadata readers when simplifying the runtime factory.

`Provider::Factory` resolves only Enable Banking explicitly; new files cannot
register additional providers. Serialized retired connector jobs remain
compatibility consumers that finish without connector effects; shared queues
are never purged. See the phase 10 record and the complete backup guide for the
current persistence contract.

## Estado bancario de movimientos retirado (28 octubre 2026)

Relay no ofrece estado bancario pendiente. Todos los movimientos existentes
participan en saldos, informes y previsiones con sus exclusiones habituales,
aunque conserven `posting_status` o flags históricos en `extra`. El MCP y la
API compartida rechazan `posting_status`; se retira `syncs_include_pending`.
Enable Banking (desde el 18 diciembre 2026) solicita BOOK y PDNG juntos; los
PDNG quedan como evidencia provisional que la siguiente sincronización completa
sustituye. Los metadatos
históricos se conservan para restauraciones
y reconciliación de duplicados, sin excluir movimientos por estado bancario.
No se altera la confirmación de Agenda, transferencias ni propuestas MCP.
