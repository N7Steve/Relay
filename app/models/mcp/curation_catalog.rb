# frozen_string_literal: true

# Supervised curation: semantic knowledge, review points, consolidation points
# and proposal verification. None of these tools needs bank evidence or a bank
# connection; targets may come from any source the user trusts.
class Mcp::CurationCatalog
  KNOWLEDGE = "Knowledge is semantic and personal: how to interpret, classify, name and group the authenticated user's movements. It complements the " \
    "operating instructions, which say how to work in Relay. A validated entry is a convention the user confirmed; a hypothesis " \
    "awaits confirmation and must not be applied as a rule."

  def self.definitions
    c = Mcp::Catalog
    text = ->(limit) { { type: "string", maxLength: limit } }
    nullable_id = { type: [ "string", "null" ] }
    concepts = { type: "array", maxItems: KnowledgeEntry::MAX_CONCEPTS, items: { type: "string", minLength: 2, maxLength: 120 },
      description: "Recognizable texts (bank concepts, merchant names, references) that identify where the entry applies." }
    status = { type: "string", enum: KnowledgeEntry::STATUSES }
    topic = { type: "string", enum: KnowledgeEntry::TOPICS }
    entry = { title: text.call(120), body: text.call(4000), examples: text.call(4000), concepts: concepts, topic: topic, status: status }
    operation = { type: "object", additionalProperties: false, required: %w[name arguments], properties: {
      name: { type: "string", maxLength: 100 }, arguments: { type: "object" }
    } }
    target = { type: "object", additionalProperties: false, required: %w[account_id balance], properties: {
      account_id: c::ID, balance: c::MONEY, date: c::DATE
    } }
    [
      c.definition("search_knowledge", c::PAGE.merge(query: text.call(200), recognize: { type: "array", maxItems: 50, items: text.call(500) },
        account_id: c::ID, include_global: c::BOOLEAN, status: status, topic: topic), read: true,
        description: "Search the authenticated user's knowledge base. #{KNOWLEDGE} query matches title, body, examples and concepts. recognize takes texts such as " \
          "bank concepts or merchant names and returns entries whose concepts appear inside them. With account_id it returns that " \
          "account's entries plus global ones (include_global: false for only the account). Without filters it lists every readable entry."),
      c.definition("get_knowledge_entry", { entry_id: c::ID }, required: %w[entry_id], read: true,
        description: "One knowledge entry with its version (pass it as expected_version when updating) and entries sharing a concept in the same scope."),
      c.definition("create_knowledge_entry", entry.merge(account_id: c::ID), required: %w[title body],
        description: "Add a knowledge entry. #{KNOWLEDGE} Search first and prefer updating an overlapping entry over adding a duplicate or a " \
          "contradiction. Generalize: record reusable conventions, not one-off classifications. Without account_id the entry is global " \
          "for the authenticated user (all their accounts, never other users); with it, it applies to that account only. Agents' entries default to hypothesis."),
      c.definition("update_knowledge_entry", entry.merge(entry_id: c::ID, account_id: nullable_id, expected_version: { type: "integer", minimum: 0 }),
        required: %w[entry_id],
        description: "Change a knowledge entry: refine its text or concepts, move its scope, or validate it (status: validated) once the user confirms. " \
          "expected_version rejects the change if someone edited the entry after you read it."),
      c.definition("delete_knowledge_entry", { entry_id: c::ID }, required: %w[entry_id], destructive: true,
        description: "Delete a knowledge entry that is wrong or superseded. Movements are not affected."),
      c.definition("create_review_point", { account_id: c::ID, start_date: c::DATE, notes: text.call(2000), corrections_reviewed: c::BOOLEAN },
        required: %w[account_id],
        description: "Record the current curated state of an account's movements (names, categories, merchants, tags, amounts, groupings) " \
          "from start_date to today, so later corrections can be read with get_curation_changes. Relay already creates one by itself " \
          "for every account an applied proposal changed, so a sync proposal does not need it. The previous point keeps the user's " \
          "corrections as pending review; pass corrections_reviewed: true only when you analyzed them all (get_curation_changes, " \
          "including pending_review) in this session. Defaults to the day after the latest consolidation, or 90 days. It changes no " \
          "movement and is not a consolidation."),
      c.definition("list_review_points", c::PAGE.merge(account_id: c::ID), required: %w[account_id], read: true,
        description: "Review points of an account, newest first, with how many movements were modified, deleted or added since each. " \
          "corrections_status: open (the latest, compared with the live ledger), pending_review (superseded with corrections not yet " \
          "analyzed, kept as they stood) or reviewed."),
      c.definition("get_curation_changes", { account_id: c::ID, review_point_id: c::ID, limit: { type: "integer", minimum: 0, maximum: 200 } },
        required: %w[account_id], read: true,
        description: "What changed in an account's movements since a review point (the open one by default): before and after of each " \
          "curated field, deleted movements and added ones. pending_review lists earlier points whose corrections were never analyzed; " \
          "read each by review_point_id. Use it when the user asks you to learn from their corrections: extract reusable " \
          "conventions and propose knowledge entries or updates. A single correction is not a rule; ask when unsure."),
      c.definition("list_consolidations", c::PAGE.merge(account_id: c::ID, changes_limit: { type: "integer", minimum: 0, maximum: 100 }),
        required: %w[account_id], read: true,
        description: "Consolidations of an account, latest declared first. Each is the user's certification that the balance and the curation " \
          "of every movement dated on or before as_of were correct when declared, regardless of earlier ones. The first is the reference: " \
          "current, or affected when a relevant change (amount, date, name, category, merchant, tags, grouping, notes, transfers, splits, " \
          "sharing; not bank references nor technical data) touched its period since; changes lists them. Earlier ones are superseded, kept " \
          "for audit. partial marks one declared under the former model, covering only its own period: the account needs a new one. " \
          "consolidated_through is the certified date while the reference is current. balanced tells whether Relay's balance on that date " \
          "still equals the certified one: a mathematically balanced account is not the same as a consolidated one."),
      c.definition("create_consolidation", { account_id: c::ID, as_of: c::DATE, balance: c::MONEY,
        balance_source: { type: "string", enum: Account::Consolidation::SOURCES }, notes: text.call(2000) }, required: %w[account_id as_of balance],
        description: "Certify an account's whole history through as_of (inclusive) at the given available balance. It replaces any earlier " \
          "consolidation as the reference, even an affected one, which need not be deleted. Only propose it when the " \
          "user explicitly confirms. Relay recalculates its own balance for that day and refuses unless it matches to the cent, or when a " \
          "current consolidation already covers a later date. Movements recorded for pending holds count, as money already committed. " \
          "Later edits stay possible and are reported."),
      c.definition("delete_consolidation", { consolidation_id: c::ID }, required: %w[consolidation_id], destructive: true,
        description: "Remove a consolidation declared by mistake; the previous one becomes the reference again, compared with the live ledger. " \
          "Never needed to consolidate anew. Movements and balances are not affected."),
      c.definition("verify_proposal", { change_set_id: c::ID, open_proposal: c::BOOLEAN,
        operations: { type: "array", maxItems: Mcp::ChangeSet::MAX_OPERATIONS, items: operation },
        targets: { type: "array", maxItems: ProposalVerification::MAX_TARGETS, items: target } }, read: true,
        description: "Rehearse a proposal against Relay's ledger and report, per affected account, the balance before, the balance after, the " \
          "net impact and, for each target, the exact difference to the cent. Operations run with your permissions and the native rules " \
          "inside a transaction that is always rolled back; nothing is saved. Verify your open proposal (open_proposal: true, or " \
          "change_set_id) and/or extra operations ({name, arguments}, which may reference the proposal with pending:<change_id>:<field>). " \
          "Targets are available balances (movements for pending holds already count) from any source: statement, app, screenshot or the " \
          "user. Verifying a proposal records its starting ledger state: approval then refuses to apply it if those accounts changed. " \
          "Never close a difference with artificial adjustments.")
    ]
  end
end
