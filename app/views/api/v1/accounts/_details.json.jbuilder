# frozen_string_literal: true

# What the Relay web edit form and account page need beyond the list row:
# the editable attributes, the type-specific ones and what the account allows.
accountable = account.accountable

json.notes account.notes
json.financial_treatment account.financial_treatment
json.archived account.archived
json.enable_transfer_matcher account.enable_transfer_matcher
json.transfer_matcher_enabled Family::AutoTransferMatchable.enabled?
json.draft account.draft?
json.linked account.linked?
json.provider_name account.provider_name
json.syncing account.syncing?
json.last_synced_at account.last_synced_at&.iso8601
json.supports_trades account.supports_trades?
json.managed_portfolio account.managed_portfolio?
json.can_delete_holdings account.can_delete_holdings?
json.contract_managed accountable.is_a?(Loan) && accountable.contract_managed?
json.mortgage_loan account.mortgage_loan?
json.family_managed api_access.family_managed?(account)
json.custom_logo account.custom_logo.attached?
json.tax_treatment account.tax_treatment
json.tax_treatment_label account.tax_treatment_label
json.accountable accountable.as_json(except: %w[id created_at updated_at])

# A member the account is shared with: their access and whether it counts in their finances.
share = account.account_shares.find_by(user: api_access.user) unless account.owner_id == api_access.user.id
json.my_share share&.as_json(only: %w[permission include_in_finances])

if accountable.is_a?(Property)
  json.address accountable.address&.as_json(only: %w[id line1 line2 locality region country postal_code])
end

if accountable.is_a?(CreditCard)
  provider_account = account.provider_account_for("EnableBankingAccount")
  json.treat_balance_as_available_credit provider_account ? provider_account.treat_balance_as_available_credit : nil
end
