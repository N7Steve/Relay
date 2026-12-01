# frozen_string_literal: true

class Mcp::ParityCatalog
  def self.definitions
    c = Mcp::Catalog
    [
      c.definition("get_capabilities", {}, read: true),
      c.definition("get_transaction", { transaction_id: c::ID }, required: [ "transaction_id" ], read: true,
        description: "One transaction with its account, category, merchant, tags and flags. household is set when it reaches a household account (its inflow or a confirmed transfer into one): inflow_transaction_id, whether it counts as a contribution (\"Aportación al hogar\"), contributor, suggested contributor and whether a member declined it."),
      c.definition("list_transfers", c::PAGE, read: true),
      c.definition("get_transfer", { transfer_id: c::ID }, required: [ "transfer_id" ], read: true),
      c.definition("list_rejected_transfers", c::PAGE, read: true),
      c.definition("get_transfer_match_candidates", { transaction_id: c::ID }, required: [ "transaction_id" ], read: true,
        description: "Existing movements in other writable accounts that could pair with this transaction as a transfer (same amount, opposite sign, within 30 days). Pass a candidate to match_transfer."),
      c.definition("list_local_securities", c::PAGE, read: true),
      c.definition("get_local_security", { security_id: c::ID }, required: [ "security_id" ], read: true),
      c.definition("refresh_insights", {})
    ]
  end
end
