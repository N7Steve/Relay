# frozen_string_literal: true

# A what-if for one loan, computed and never saved (Loan::Scenario): the loan
# as it stands (baseline) against the change asked about (proposal), the same
# comparison under several index paths, and, for an extra repayment, both
# ways of applying it.

scenario = @scenario
currency = scenario.currency
money = ->(amount) { amount.nil? ? nil : (amount.is_a?(Money) ? amount : Money.new(amount, currency)).as_json }

outcome = lambda do |result|
  next nil if result.nil?

  {
    next_payment: money.call(result.next_payment),
    payment_after_change: money.call(result.payment_after_change),
    remaining_interest: money.call(result.remaining_interest),
    remaining_paid: money.call(result.remaining_paid),
    costs: money.call(result.costs),
    total_cost: money.call(result.total_cost),
    payoff_date: result.payoff_date&.iso8601
  }
end

json.as_of scenario.as_of.iso8601
json.currency currency
json.structured @loan.structured_rate?

# What was simulated, defaults included (the change on the next revision,
# the extra repayment on the next instalment), so a form can start from them.
json.inputs do
  json.index_shift scenario.index_shift.to_d.to_s("F")
  json.change_kind scenario.change_kind
  json.change_on scenario.change_on&.iso8601
  json.change_rate scenario.change_rate&.to_d&.to_s("F")
  json.change_spread scenario.change_spread&.to_d&.to_s("F")
  json.change_cost scenario.change_cost&.to_d&.to_s("F")
  json.keep_bonuses scenario.keep_bonuses
  json.prepayment_amount scenario.prepayment_amount&.to_d&.to_s("F")
  json.prepayment_on scenario.prepayment_on&.iso8601
  json.prepayment_mode scenario.prepayment_mode
  json.prepayment_fee scenario.prepayment_fee&.to_d&.to_s("F")
end

latest = scenario.latest_index if @loan.structured_rate?
json.latest_index latest && {
  index_key: latest.index_key,
  name: t("reference_rates.indexes.#{latest.index_key}", default: latest.index_key),
  month: latest.month.iso8601,
  value: latest.published_value.to_s("F")
}

json.baseline outcome.call(scenario.baseline)
json.proposal outcome.call(scenario.proposal)
json.net_saving money.call(scenario.net_saving)
json.months_saved scenario.months_saved

# Only for a loan whose rate follows an index: the comparison at −1, 0, +1
# and +2 points on the latest value.
sensitivity = @loan.structured_rate? ? scenario.sensitivity : []
json.sensitivity sensitivity do |row|
  json.shift row[:shift].to_s("F")
  json.index_value latest ? (latest.published_value + row[:shift]).to_s("F") : nil
  json.baseline outcome.call(row[:baseline])
  json.proposal outcome.call(row[:proposal])
end

# The extra repayment applied both ways (reduce term, reduce instalment),
# with any change of terms kept, so the choice can be read side by side.
if scenario.prepayment? && scenario.proposal
  json.prepayment_modes(Loan::Prepayment::MODES.map do |mode|
    alternative = if mode == scenario.prepayment_mode
      scenario
    else
      Loan::Scenario.new(loan: @loan, as_of: scenario.as_of, **scenario.attributes.symbolize_keys.merge(prepayment_mode: mode))
    end
    {
      mode: mode,
      outcome: outcome.call(alternative.proposal),
      net_saving: money.call(alternative.net_saving),
      months_saved: alternative.months_saved
    }
  end)
else
  json.prepayment_modes []
end
