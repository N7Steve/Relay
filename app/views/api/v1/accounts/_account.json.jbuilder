# frozen_string_literal: true

balance_money = account.balance_money
cash_balance_money = account.cash_balance_money

json.id account.id
json.name account.name
json.balance balance_money.format
json.balance_cents((balance_money.amount * balance_money.currency.minor_unit_conversion).round(0).to_i)
json.cash_balance cash_balance_money.format
json.cash_balance_cents((cash_balance_money.amount * cash_balance_money.currency.minor_unit_conversion).round(0).to_i)
json.currency account.currency
json.classification account.classification
json.account_type account.accountable_type&.underscore
json.subtype account.subtype
json.subtype_label account.short_subtype_label
# Roboadvisors and managed funds: their value is declared, they take no hand-made transactions.
json.managed_portfolio account.managed_portfolio?
json.status account.status
json.archived account.archived
# Shared household account (members split its expenses; see get_household_report).
json.household account.household?
# Part of the balance that counts in the requesting user's net worth: their
# weight in a household account they belong to, 1 otherwise.
household_members = account.household_members
my_membership = household_members.find { |member| member.user_id == api_access.user.id } if household_members.size >= Account::Household::MIN_MEMBERS
json.finance_share my_membership ? (my_membership.share_weight.to_r / household_members.sum(&:share_weight)).round(6).to_f : 1
json.shared account.shared?
json.excluded_from_net_worth account.excluded_from_net_worth?
json.owner do
  if account.owner
    json.id account.owner.id
    json.name account.owner.display_name
  else
    json.nil!
  end
end

# Same 30-day series and trend as the classic sidebar sparkline.
if @include_sparkline
  json.sparkline do
    series = account.sparkline_series
    trend = series.trend
    json.percent trend&.percent&.finite? ? trend.percent : nil
    tone = case trend&.color
    when "var(--color-success)" then "positive"
    when "var(--color-destructive)" then "negative"
    else "neutral"
    end
    json.tone tone
    json.points series.values.map { |value| value.value.amount.to_f.round(2) }
  end
end
json.capabilities api_access.account_capabilities(account)
json.institution_name account.institution_name
json.institution_domain account.institution_domain
json.logo_url account.logo_url(proxy: true)
json.created_at account.created_at.iso8601
json.updated_at account.updated_at.iso8601
