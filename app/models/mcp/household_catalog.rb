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
        description: "Household setup of a shared account (for example a common mortgage account): members with their share weights, initials and avatar_key (changes with their profile picture), users eligible to join (owner and users it is shared with), and the native contribution marker. Contributions are named after their contributor (\"Aportación · Daniel\")."),
      c.definition("set_household_members", { account_id: c::ID, members: { type: "array", maxItems: 20, items: member } }, required: %w[account_id members],
        description: "Replace the members who share a household account, and their share weights (default 1 = equal parts). At least two members; an empty list turns it back into an ordinary account. Members must own the account or have it shared with them. Requires write access to the account."),
      c.definition("get_household_overview", period.merge(account_id: c::ID, history_start_date: c::DATE), required: %w[start_date end_date], read: true,
        description: "Household page for the caller: the household accounts they belong to, the members' combined wealth (assets, liabilities, net, in the family currency) with its net history up to today (from history_start_date, default one year ago, and never before the first recorded balance, so an early date returns all of it), each member's lifetime position in the selected account's common fund (default account: the first deposit account; contributed, contributed_common, contributed_specific, withdrawn, shortfall = common contributions still missing to match the member who put in most by weight, ahead = how far that member leads the next one), contribution_months (each member's common contributions per month in the account currency for the twelve months up to end_date or since the first contribution: [{ month, members: { user_id: amount } }]), and that account's adjustments and expenses in the period. portfolio, history, lifetime or contribution_months are null when an exchange rate is missing."),
      c.definition("record_suggested_household_contributions", period.merge(account_id: c::ID), required: %w[account_id start_date end_date],
        description: "Record, as common contributions, every household inflow of the period whose contributor is unambiguous (a confirmed transfer from a member's own account). Requires write access to the household account."),
      c.definition("get_household_report", period.merge(account_id: c::ID), required: %w[account_id start_date end_date], read: true,
        description: "Household report in the account currency: net expenses by top-level category, shares, contributions, withdrawals, compensations (outflows marked as household adjustments), and each member's balance and common fund status for the period (target = what matches the member who put in most by weight, pending = what is missing to reach it, ahead = how far the member who put in most leads the next one; there is no agreed monthly amount). The report includes pending inflows, other inflows and outflows, and net activity for reconciliation. Expenses include mortgage instalments."),
      c.definition("list_household_contributions", c::PAGE.merge(period).merge(account_id: c::ID, contributor_id: c::ID, purpose: purpose), required: [ "account_id" ], read: true,
        description: "Recorded contributions into a household account, newest first, with contributor, purpose, notes, funded expense and both transfer legs."),
      c.definition("list_household_contribution_candidates", c::PAGE.merge(period).merge(account_id: c::ID), required: [ "account_id" ], read: true,
        description: "Household inflows pending review, newest first. A confirmed transfer from a member's personal account includes suggested_contributor_id. Categorized refunds are included in net expenses."),
      c.definition("record_household_contribution", { transaction_id: c::ID, contributor_id: c::ID, purpose: purpose, notes: c::STRING, funded_transaction_id: { type: [ "string", "null" ] } },
        required: %w[transaction_id contributor_id],
        description: "Record or update a contribution from its household inflow. Relay normalizes the inflow and the other leg of a confirmed transfer. purpose=common funds shared costs; purpose=specific can link an expense of the same household account using funded_transaction_id. Requires write access to the household account."),
      c.definition("delete_household_contribution", { transaction_id: c::ID }, required: [ "transaction_id" ], destructive: true,
        description: "Stop treating a household inflow as a contribution (untick «Aportación al hogar»): it is not recorded or suggested again automatically until recorded by hand. Movements and names are kept."),
      c.definition("set_transaction_household_split", { transaction_id: c::ID, user_ids: c::IDS }, required: %w[transaction_id user_ids],
        description: "Choose which household members share a movement of a household account (for example a purchase only two of three members share). Shares follow their weights. An empty list returns to the default: every member.")
    ]
  end
end
