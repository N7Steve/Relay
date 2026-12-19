# Development guides

Start with [repository guidance](../../AGENTS.md), then read the guide for the work
being changed. These guides hold the detailed conventions and procedures.

| Task | Guide |
| --- | --- |
| Understand the domain and write Rails code | [Architecture and conventions](architecture.md) |
| Preserve balance, report and forecast behavior | [Financial effects matrix](financial-effects.md) |
| Set up an environment, run checks or prepare a PR | [Development and verification](development.md) |
| Run local Linux tests and checks from Windows with Docker | [Docker tests](docker-tests.md) |
| Implement or verify full family backups | [Complete backups](backups.md) |
| Migrate configuration and preserve historical backup data | [Relay configuration and historical data](relay-compatibility.md) |
| Prepare the final installation cut and choose its scope | [Migration runbook](../migration/final-runbook.md) and [decision form](../migration/final-decisions.md) |
| Know the maintained product scope and retired modules | [Relay product scope](../product-scope.md) |
| Install/update Relay as a TrueNAS YAML Custom App | [TrueNAS deployment](../hosting/truenas.md) |
| Work on the Angular interface (`web/`) or its port and session | [Relay web](../hosting/relay-web.md) |
| Start the app locally in Windows and test it in Chrome | [Local Docker app](docker-local-app.md) |
| Write behavioral tests and fixtures | [Testing](testing.md) |
| Change design tokens or `DS::*` primitives | [Design system](design-system.md) |
| Change views, components, CSS, Stimulus or localization | [UI](ui.md) |
| Add or modify an API v1 endpoint | [API endpoint consistency](api-endpoint-consistency.md) |
| Change provider imports, pending/FX metadata or diagnostics | [Provider sync guidance](providers.md) |
| Add a typed classification provider (Jev/TypeSafe) | [Classification provider walkthrough](adding-a-classification-provider.md) |
| Preserve the disabled telemetry and survey policy | [Feedback surveys](feedback-surveys.md) |
| Gate or release a preview feature | [Preview-feature gating](gating-a-preview-feature.md) |
| Change goals, pledges or reconciliation | [Goals](goals.md) |
| Change loan schedules, rate periods, revisions or posted interest | [Loans](loans.md) |
| Change household accounts, contributions, compensations or members' shares | [Households](households.md) |
| Change the bank evidence layer (original bank movements, ingestion, queries) | [Bank evidence](../api/bank-evidence.md) |
| Change knowledge, review points, consolidations or proposal verification | [Supervised curation](../api/curation.md) |

## External wealth integration

[External financial access](wealth-agent-harness.md) links the new Relay API/MCP
roadmap and capability inventory. The legacy MCP and builtin assistant are
retired; the new opt-in MCP and daily operations are described in the
[MCP contract](../api/mcp.md).
The [integration/admin contract](../api/integrations-administration.md) and
[release guide](../api/mcp-release.md) record delegated authority, native human
flows, coverage auditing and the separate production verification gate.
The [pending change contract](../api/mcp-pending-changes.md) describes mandatory
web approval of MCP writes and the Settings review section.
The [wealth blueprint](wealth-blueprint.md) is reference architecture for that
separate system. Its working-memory files, private document vault and operating
protocol apply to that external project, not to every change in this repository.

## Instruction maintenance

[Harness adapters](harness-adapters.md) documents discovery, supported imports,
scoped loading and legacy helpers. The [preservation map](instruction-preservation-map.md)
records the inventory, history, dispositions and intentional policy decisions for
the consolidation; it is an audit record rather than additional coding policy.
