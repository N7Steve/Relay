# frozen_string_literal: true

# Hands the Agenda series that pays the instalment to the loan, or creates it
# from a paying account. Once the loan owns it, every occurrence pays the
# schedule's instalment and Agenda shows it read-only.
# See Loans::InstalmentSeriesController.
class Api::V1::Loans::InstalmentSeriesController < Api::V1::Loans::BaseController
  def create
    if @loan.instalment_series
      return render_json({ error: "conflict", message: "The loan already owns its instalment series" }, status: :conflict)
    end

    attributes = typed_attributes(:instalment_series, strings: %i[scheduled_payment_id source_account_id title])
    options = Loan::WriteOptions.new(@loan, user: current_resource_owner)

    series = attributes[:scheduled_payment_id] && options.series_candidates.find_by(id: attributes[:scheduled_payment_id])
    source = series.nil? && attributes[:source_account_id] ? options.source_accounts.find_by(id: attributes[:source_account_id]) : nil

    if series.nil? && source.nil?
      return render_validation_error("Choose a series to adopt or an account to pay the instalment from")
    end

    @series = @loan.adopt_instalment_series!(scheduled_payment: series, source_account: source, title: attributes[:title])
    render_json({
      id: @series.id,
      title: @series.title,
      source_account_id: @series.account_id,
      next_run_date: @series.next_run_date&.iso8601,
      amount: @series.amount_money.as_json
    }, status: :created)
  end
end
