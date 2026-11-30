# frozen_string_literal: true

# Everything the web loan page shows (Overview, Schedule, Interest rate with
# its index values, Prepayments and Contract), for one reference date.

loan = @loan
account = @account
as_of = @as_of
schedule = loan.amortization_schedule
next_payment = schedule&.payments&.find { |payment| payment.date >= as_of }
# The instalment due next, split into what it repays, costs and insures.
breakdown = next_payment && loan.payment_breakdown(payment_number: next_payment.number, as_of: as_of)
balance = account.balance.to_d.abs

json.as_of as_of.iso8601
# Whether the user may change the loan's terms (on the classic page): owner
# or full control. Reading needs only access.
json.can_edit @can_edit
# Index values are instance-wide: only a super admin may type one.
json.can_edit_index @can_edit && @viewer.super_admin?

json.account do
  json.partial! "api/v1/accounts/account", account: account
end

json.summary do
  json.partial! "api/v1/loans/summary", loan: loan, as_of: as_of
end

if breakdown
  json.current_instalment do
    json.number breakdown[:number]
    json.date breakdown[:date].iso8601
    json.total breakdown[:total].as_json
    json.principal breakdown[:principal].as_json
    json.interest breakdown[:interest].as_json
    json.insurance breakdown[:insurance].as_json
    json.ratios do
      json.principal breakdown[:ratios][:principal].round(4)
      json.interest breakdown[:ratios][:interest].round(4)
      json.insurance breakdown[:ratios][:insurance].round(4)
    end
  end
else
  json.current_instalment nil
end

# The Overview's terms card.
json.terms do
  json.subtype loan.subtype
  json.mortgage loan.mortgage?
  json.rate_type loan.rate_type
  json.interest_accrual loan.interest_accrual
  json.interest_tracking loan.interest_tracking?
  json.contract_managed loan.contract_managed?
  json.origination_date loan.origination_date&.iso8601
  json.maturity_date loan.maturity_date&.iso8601
  json.term_months loan.term_months
  json.months_elapsed loan.months_elapsed(as_of: as_of)
  json.remaining_months loan.remaining_months(as_of: as_of)
  json.original_payoff_date schedule&.payoff_date&.iso8601
  json.total_cost loan.total_cost&.as_json
  json.insurance loan.insurance.present?
  json.total_insurance loan.insurance.present? ? loan.total_insurance.as_json : nil
  json.insurance_rate loan.insurance_rate&.to_d&.to_s("F")
  json.insurance_rate_type loan.insurance_rate_type
  json.down_payment loan.down_payment && Money.new(loan.down_payment, account.currency).as_json
  json.leverage_ratio loan.initial_leverage_ratio&.round(2)
  json.leverage_band loan.leverage_band&.to_s
  # The stored terms as the edit form takes them.
  json.initial_balance loan.initial_balance&.to_d&.to_s("F")
  json.interest_rate loan.interest_rate&.to_d&.to_s("F")
  json.start_date loan.start_date&.iso8601
  json.rate_changes loan.variable_rates do |date, rate|
    json.effective_date date.iso8601
    json.rate rate.to_s("F")
  end
end

json.rate do
  json.structured loan.structured_rate?
  json.current_rate loan.current_variable_rate(as_of)&.to_d&.to_s("F")
  # Posting interest with daily accrual is what reproduces the lender's
  # figures; without it the rate tab warns that the debt is approximate.
  json.exact_interest loan.interest_tracking? && loan.daily_accrual?

  if loan.structured_rate?
    reviewer = loan.rate_reviewer
    timeline = reviewer.timeline(as_of: as_of)
    current = reviewer.revision_on(as_of, as_of: as_of)
    upcoming = reviewer.next_revision(as_of: as_of)

    if current
      json.current do
        json.partial! "api/v1/loans/revision", revision: current, as_of: as_of
      end
    else
      json.current nil
    end

    if upcoming
      # The first instalment sized at the new rate, as the web Rates tab
      # quotes it.
      first_payment_after = loan.payment_dates.find { |date| date > upcoming.effective_on }
      new_payment = first_payment_after && loan.payment_due_on(first_payment_after)

      json.next_revision do
        json.partial! "api/v1/loans/revision", revision: upcoming, as_of: as_of
        json.new_payment new_payment&.as_json
        json.new_payment_date new_payment ? first_payment_after.iso8601 : nil
      end
    else
      json.next_revision nil
    end

    # History, anything due and not recorded yet, and the next one ahead.
    shown = timeline.select do |revision|
      revision.persisted? || revision.effective_on <= as_of || revision.equal?(upcoming)
    end
    json.revisions shown do |revision|
      json.partial! "api/v1/loans/revision", revision: revision, as_of: as_of
    end

    # Every revision still ahead, projected from today's periods and bonuses
    # with the latest index value held flat: the forecast behind the schedule.
    json.forecast(timeline.select { |revision| revision.new_record? && revision.effective_on > as_of }) do |revision|
      json.partial! "api/v1/loans/revision", revision: revision, as_of: as_of
    end
    json.index_gap reviewer.first_index_gap(as_of: as_of)&.iso8601

    json.periods loan.rate_periods.to_a do |period|
      json.partial! "api/v1/loans/rate_period", period: period
    end

    # Savings are a year of the bonus on today's debt, as the web table says.
    json.bonus_balance Money.new(balance, account.currency).as_json
    json.bonuses loan.rate_bonuses.ordered.to_a do |bonus|
      json.partial! "api/v1/loans/rate_bonus", bonus: bonus, balance: balance
    end

    index_keys = loan.rate_periods.filter_map(&:reference_index).uniq
    if index_keys.any?
      index_key = index_keys.last
      values = ReferenceRate.for_index(index_key).order(:month).to_a
      latest = values.last

      json.index do
        json.key index_key
        json.name t("reference_rates.indexes.#{index_key}", default: index_key)
        json.auto_import ExternalAccess.enabled?(:reference_rates)
        json.latest latest && { month: latest.month.iso8601, value: latest.published_value.to_s("F"), source: latest.source }
        # Monthly values, oldest first, from two years before the loan started.
        since = (loan.origination_date || as_of).beginning_of_month << 24
        json.history(values.select { |row| row.month >= since }) do |row|
          json.month row.month.iso8601
          json.value row.published_value.to_s("F")
          json.source row.source
        end
        # How projections treat the index: the latest value held flat.
        json.assumption "flat"
      end
    else
      json.index nil
    end
  else
    json.current nil
    json.next_revision nil
    json.revisions []
    json.forecast []
    json.index_gap nil
    json.periods []
    json.bonus_balance nil
    json.bonuses []
    json.index nil
  end
end

if schedule
  projection = loan.payoff_projection(as_of: as_of)
  resolver = Loan::RateResolver.new(loan)

  json.schedule do
    json.currency schedule.currency
    json.re_amortising schedule.re_amortising?
    json.opening_payment schedule.periodic_payment.as_json
    json.total_interest schedule.total_interest.as_json
    json.total_paid schedule.total_paid.as_json
    json.remaining_interest schedule.interest_after(as_of).as_json
    json.payoff_date schedule.payoff_date&.iso8601
    json.projected_payoff_date projection.payoff_date&.iso8601
    json.projection do
      json.applicable projection.applicable?
      json.converged projection.applicable? ? projection.converged? : nil
      json.months_saved projection.converged? ? projection.months_saved : nil
      json.interest_saved projection.converged? ? projection.interest_saved.as_json : nil
      balloon = projection.balloon_amount if projection.applicable? && !projection.converged?
      json.balloon balloon&.as_json
    end
    # Every contractual instalment, oldest first. Amounts are decimal strings
    # in the schedule's currency; `past` marks the ones due on or before as_of
    # and `rate` is the annual rate the period accrued at (from its opening).
    previous_date = loan.origination_date
    json.payments schedule.payments do |payment|
      json.number payment.number
      json.date payment.date.iso8601
      json.payment payment.payment.amount.to_d.to_s("F")
      json.principal payment.principal.amount.to_d.to_s("F")
      json.interest payment.interest.amount.to_d.to_s("F")
      json.prepayment payment.prepayment.amount.to_d.to_s("F")
      json.ending_balance payment.ending_balance.amount.to_d.to_s("F")
      json.rate resolver.accrual_rate_for(previous_date || payment.date)&.to_d&.to_s("F")
      json.past payment.date <= as_of
      previous_date = payment.date
    end
  end
else
  json.schedule nil
end

# `linked`: whether the money reached the loan account.
json.prepayments loan.prepayments.to_a do |prepayment|
  json.partial! "api/v1/loans/prepayment", prepayment: prepayment
end

json.contract do
  json.managed loan.contract_managed?
  series = loan.instalment_series
  if series
    json.series do
      json.title series.title
      json.source_account_name series.account.name
      json.next_run_date series.next_run_date&.iso8601
      json.next_amount series.next_run_date && Money.new(series.amount_for(series.next_run_date), series.currency).as_json
    end
  else
    json.series nil
  end
  # Movements the contract does not account for, listed for removal.
  foreign = loan.contract_managed? ? loan.foreign_entries.to_a : []
  json.foreign_entries foreign do |entry|
    json.id entry.id
    json.date entry.date.iso8601
    json.name entry.name
    json.amount entry.amount_money.as_json
    json.entryable_type entry.entryable_type
  end
end

# What the forms on the loan page offer, for a user who may change it: the
# accounts money can come from and the series that could pay the instalment.
if @can_edit
  options = Loan::WriteOptions.new(loan, user: @viewer)
  json.write_options do
    json.source_accounts options.source_accounts.to_a do |source|
      json.id source.id
      json.name source.name
    end
    json.series_candidates options.series_candidates.to_a do |series|
      json.id series.id
      json.title series.title
      json.account_name series.account.name
      json.amount series.amount_money.as_json
      json.next_run_date series.next_run_date&.iso8601
    end
    json.default_series_title options.default_series_title
    json.next_payment_date loan.payment_dates.find { |date| date >= as_of }&.iso8601
  end
else
  json.write_options nil
end
