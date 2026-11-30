# frozen_string_literal: true

# Shared household accounts: members, contributions and how expenses divide.
class Mcp::HouseholdCatalog
  def self.definitions
    c = Mcp::Catalog
    period = { start_date: c::DATE, end_date: c::DATE }
    purpose = { type: "string", enum: HouseholdContribution::PURPOSES }
    member = { type: "object", additionalProperties: false, required: %w[user_id],
      properties: { user_id: c::ID, share_weight: { type: "integer", minimum: 1, maximum: HouseholdMember::MAX_WEIGHT } } }
    [
      c.definition("get_household", { account_id: c::ID }, required: [ "account_id" ], read: true,
        description: "Household setup of a shared account (for example a common mortgage account): members with their share weights, users eligible to join (owner and users it is shared with), and the normalized contribution name and tag."),
      c.definition("set_household_members", { account_id: c::ID, members: { type: "array", maxItems: 20, items: member } }, required: %w[account_id members],
        description: "Replace the members who share a household account and their share weights (default 1 = equal parts). At least two members; an empty list turns it back into an ordinary account. Members must own the account or have it shared with them. Requires write access to the account."),
      c.definition("get_household_report", period.merge(account_id: c::ID), required: %w[account_id start_date end_date], read: true,
        description: "Household report for a shared account and period, in the account currency: expenses by top-level category with each member's share, contributions per member (common fund vs specific expenses), withdrawals back to members, each member's balance (contributed - withdrawn - share; positive = put in more than their part) and inflows pending review. Expenses include the mortgage instalment (loan_payment)."),
      c.definition("list_household_contributions", c::PAGE.merge(period).merge(account_id: c::ID, contributor_id: c::ID, purpose: purpose), required: [ "account_id" ], read: true,
        description: "Recorded contributions into a household account, newest first, with contributor, purpose, notes, funded expense and both transfer legs."),
      c.definition("list_household_contribution_candidates", c::PAGE.merge(period).merge(account_id: c::ID), required: [ "account_id" ], read: true,
        description: "Inflows into a household account not yet recorded as contributions, newest first, with suggested_contributor_id when the inflow is a transfer from an account a member owns. Review them and use record_household_contribution; categorized non-transfer inflows (refunds) can stay unrecorded."),
      c.definition("record_household_contribution", { transaction_id: c::ID, contributor_id: c::ID, purpose: purpose, notes: c::STRING, funded_transaction_id: { type: [ "string", "null" ] } },
        required: %w[transaction_id contributor_id],
        description: "Record or update a contribution. transaction_id is the inflow in the household account. Relay renames it (and the contributor's transfer leg) to the normalized contribution name and adds each owner's household contribution tag. purpose=common funds shared costs; purpose=specific funds a particular expense (optionally funded_transaction_id, an outflow of the same account) whose members are set with set_transaction_household_split. Requires write access to the household account."),
      c.definition("delete_household_contribution", { transaction_id: c::ID }, required: [ "transaction_id" ], destructive: true,
        description: "Stop treating a household inflow as a contribution and remove the contribution tag. Movements and names are kept."),
      c.definition("set_transaction_household_split", { transaction_id: c::ID, user_ids: c::IDS }, required: %w[transaction_id user_ids],
        description: "Choose which household members share a movement of a household account (for example a purchase only two of three members share). Shares follow their weights. An empty list returns to the default: every member.")
    ]
  end
end
