# frozen_string_literal: true

json.id transaction.id
json.date transaction.entry.date
json.amount transaction.entry.amount_money.format

# Agent/automation-friendly numeric fields (avoid localized parsing and clarify sign)
# `amount` in v1 is a localized string and may follow an accounting sign convention.
# Expose minor units (cents) as integers to make the API agent-friendly.
# Uses currency.minor_unit_conversion (e.g. 100 for USD/EUR, 1 for JPY, 1000 for KWD).
amount_money = transaction.entry.amount_money
conversion_factor = amount_money.currency.minor_unit_conversion
amount_cents = (amount_money.amount * conversion_factor).round(0).to_i.abs
json.amount_cents amount_cents
json.signed_amount_cents(transaction.entry.classification == "income" ? amount_cents : -amount_cents)

json.currency transaction.entry.currency
json.name transaction.entry.name
json.notes transaction.entry.notes
json.external_id transaction.entry.external_id
json.source transaction.entry.source
json.user_modified transaction.entry.user_modified
json.classification transaction.entry.classification

account = transaction.entry.account
transfer = transaction.transfer
# Managed-portfolio valuations, contributions, withdrawals and transfers have a
# deterministic name and a read-only native classification.
native_operation = transaction.native_managed_operation
json.kind transaction.kind
json.native_operation native_operation
# The portfolio value a managed valuation anchors to; nil for historical adjustments.
json.investment_value_target transaction.investment_value_target&.to_s("F")
json.shared_expense transaction.shared_expense?
json.excluded transaction.entry.excluded?

# What the caller may change, and why the rest is closed (Transaction::EditPolicy):
# locked_by is loan_contract, scheduled or household_contribution, or nil.
edit_policy = Transaction::EditPolicy.new(transaction, access: api_access,
  locks: @edit_locks&.fetch(transaction.id, []),
  split_parent: @split_parent_ids&.include?(transaction.entry.id))
json.editable_fields edit_policy.editable_fields
json.deletable edit_policy.deletable?
json.locked_by edit_policy.locked_by
json.household_contribution edit_policy.locked?("household_contribution")
# The account's reference consolidation when it covers the movement's date:
# editing stays possible, but a relevant change affects that consolidation.
consolidated_as_of = (@consolidated_through || Account::Consolidation.certified_dates(account.id))[account.id]
json.consolidated_through(consolidated_as_of && transaction.entry.date <= consolidated_as_of ? consolidated_as_of : nil)

# Account information
json.account do
  json.id account.id
  json.name account.name
  json.account_type account.accountable_type.underscore
end

# Category information
if transaction.category.present?
  json.category do
    json.id transaction.category.id
    json.name transaction.category.name
    json.color transaction.category.color
    json.icon transaction.category.lucide_icon
  end
else
  json.category nil
end

# Merchant information
if transaction.merchant.present?
  json.merchant do
    json.id transaction.merchant.id
    json.name transaction.merchant.name
    json.logo_url transaction.merchant.display_logo_url(family: Current.family, proxy: true)
  end
else
  json.merchant nil
end

# Tags
json.tags transaction.visible_tags do |tag|
  json.id tag.id
  json.name tag.name
  json.color tag.color
end

# Transfer information (if this transaction is part of a transfer)
if transfer.present? && api_access.allowed?(transfer.inflow_transaction.entry.account, :read) && api_access.allowed?(transfer.outflow_transaction.entry.account, :read)
  json.transfer do
    json.id transfer.id

    # Other transaction in the transfer
    if transfer.inflow_transaction_id == transaction.id
      inflow_transaction = transaction
      other_transaction = transfer.outflow_transaction
    else
      inflow_transaction = transfer.inflow_transaction
      # When rendering the outflow, the inflow is the counterparty transaction.
      other_transaction = inflow_transaction
    end

    json.amount inflow_transaction.entry.amount_money.abs.format
    json.currency inflow_transaction.entry.currency

    if other_transaction.present?
      json.other_account do
        json.id other_transaction.entry.account.id
        json.name other_transaction.entry.account.name
        json.account_type other_transaction.entry.account.accountable_type.underscore
      end
    end
  end
else
  json.transfer nil
end

# The member behind the movement (Transaction#counterparty_member_for): in a
# household account the contributor or transfer counterparty, the caller
# included; elsewhere another member's side of a transfer. Only the member is
# exposed, never their account.
counterparty_owner = transaction.counterparty_member_for(api_access.user)
if counterparty_owner
  avatar = counterparty_owner.profile_image
  json.counterparty_owner do
    json.id counterparty_owner.id
    json.name counterparty_owner.display_name
    json.initials counterparty_owner.initials
    # Changes when the picture does, so clients can cache it; nil without one.
    json.avatar_key(avatar.attached? ? avatar.blob.checksum : nil)
  end
else
  json.counterparty_owner nil
end
# The other side is a household account: shown as the household, not as a member.
json.counterparty_household transaction.counterparty_household?

# Additional metadata
json.created_at transaction.created_at.iso8601
json.updated_at transaction.updated_at.iso8601
