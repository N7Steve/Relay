# frozen_string_literal: true

# Bank evidence: original bank movements kept apart from Relay's ledger.
class Mcp::BankEvidenceCatalog
  LAYER = "Bank evidence is factual history of what the bank reported, separate from Relay's ledger: it never creates, " \
    "changes or conditions Relay movements, balances or reports, and keeps no correspondence with them. Relay stays the " \
    "accounting authority; reconcile by comparing with search_transactions and propose ledger changes with the usual tools."

  def self.definitions
    c = Mcp::Catalog
    nullable_id = { type: [ "string", "null" ] }
    text = ->(limit) { { type: "string", maxLength: limit } }
    absolute = c::ABSOLUTE_MONEY
    currency = { type: "string", pattern: "^[A-Z]{3}$" }
    item = { type: "object", additionalProperties: false, required: %w[booked_on amount direction], properties: {
      booked_on: c::DATE, value_date: c::DATE, amount: absolute,
      direction: { type: "string", enum: BankEvidence::Item::DIRECTIONS }, currency: currency,
      description: text.call(1000), counterparty_name: text.call(255), counterparty_account: text.call(64),
      remittance_information: text.call(2000), bank_reference: text.call(255), bank_transaction_code: text.call(64),
      merchant_category_code: text.call(8), balance_after: c::MONEY, original_amount: absolute, original_currency: currency,
      exchange_rate: absolute, raw: { type: "object", description: "Original payload as received (at most 32 KiB). Kept verbatim with sorted keys." }
    } }
    source = { name: text.call(120), institution_name: text.call(120), account_identifier: text.call(64) }
    [
      c.definition("list_bank_evidence_sources", c::PAGE.merge(account_id: c::ID, include_archived: c::BOOLEAN), read: true,
        description: "Bank evidence sources the caller can read, with their linked Relay account (if any), record count and booked date range. #{LAYER} " \
          "A source linked to an account follows that account's permissions; an unlinked source is visible to its owner only."),
      c.definition("get_bank_evidence_source", { source_id: c::ID }, required: [ "source_id" ], read: true,
        description: "One bank evidence source with its statistics and whether the caller can manage it (manage = write access to the linked account, or owner of an unlinked source)."),
      c.definition("search_bank_evidence", c::PAGE.merge(source_id: c::ID, account_id: c::ID, batch_id: c::ID, start_date: c::DATE, end_date: c::DATE,
        min_amount: absolute, max_amount: absolute, direction: { type: "string", enum: BankEvidence::Item::DIRECTIONS }, currency: currency,
        search: text.call(200), order: { type: "string", enum: %w[desc asc] }), read: true,
        description: "Search original bank movements by booked date, absolute amount, direction, currency and text (description, counterparty, " \
          "remittance, reference). Without source_id or account_id it searches every readable source. Each record has amount (absolute), " \
          "direction (credit = money in, debit = money out) and ledger_amount with Relay's sign (positive = outflow), so it compares " \
          "directly with search_transactions. pending = true marks an authorization the bank has not booked yet: it is real spending, and the " \
          "bank sync deletes it once it is booked (arriving as a booked record) or cancelled. Newest first unless order=asc. #{LAYER}"),
      c.definition("get_bank_evidence_record", { record_id: c::ID }, required: [ "record_id" ], read: true,
        description: "One bank movement with its original raw payload, the batch that brought it (channel, origin, submitter) and an integrity check of its content digest."),
      c.definition("list_bank_evidence_batches", c::PAGE.merge(source_id: c::ID), required: [ "source_id" ], read: true,
        description: "Ingestions of a source, newest first: channel, origin, declared period and reported balance, received, inserted, duplicate and differing counts."),
      c.definition("create_bank_evidence_source", source.merge(currency: currency, account_id: c::ID), required: %w[name],
        description: "Create a bank evidence source (one bank account as the bank reports it). currency defaults to the linked account's or the family's. " \
          "Linking requires write access to the account; an account has at most one source. Creating a source changes nothing in Relay's ledger."),
      c.definition("update_bank_evidence_source", source.merge(source_id: c::ID, account_id: nullable_id, archived: c::BOOLEAN), required: [ "source_id" ],
        description: "Rename, link (account_id), unlink (account_id: null) or archive a source. Archived sources keep their evidence and accept no new ingestions. " \
          "Linking or unlinking never touches the account's movements or balances."),
      c.definition("delete_bank_evidence_source", { source_id: c::ID }, required: [ "source_id" ], destructive: true,
        description: "Delete a source and all its bank evidence (records and batches). Relay movements and balances are not affected. Not reversible except from a backup."),
      c.definition("ingest_bank_evidence", { source_id: c::ID, items: { type: "array", minItems: 1, maxItems: BankEvidence::Ingestion::MAX_ITEMS, items: item },
        origin: text.call(255), period_start: c::DATE, period_end: c::DATE, balance_amount: c::MONEY, balance_date: c::DATE }, required: %w[source_id items],
        description: "Add booked bank movements to a source as one batch (all or nothing). amount is absolute; direction credit = money in, debit = money out; " \
          "currency defaults to the source's. Lines already kept (same date, direction, amount, currency, reference, counterparty and texts, counting repeats " \
          "within the submission) are reported as duplicates and never overwritten, so overlapping statements can be sent safely. Evidence is never edited. " \
          "Optional origin (file or export name), declared period (every line must fall inside) and bank-reported balance at a date. #{LAYER}"),
      c.definition("sync_bank_evidence_source", { source_id: c::ID }, required: %w[source_id],
        description: "Request an incremental or historical Enable Banking sync for a bank evidence source connected to Enable Banking. " \
          "Requires bank_sync external access, family admin authority, write access to the source and an unexpired human bank consent. " \
          "Ingests booked movements into bank evidence only and never touches Relay ledger movements or balances.")
    ]
  end
end
