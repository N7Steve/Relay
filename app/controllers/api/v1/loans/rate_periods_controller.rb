# frozen_string_literal: true

# A loan's rate periods (tramos): fixed, or an index plus a spread. Saving,
# editing or deleting one records again the calculated revisions from its
# start; confirmed revisions are never touched. See Loans::RatePeriodsController.
class Api::V1::Loans::RatePeriodsController < Api::V1::Loans::BaseController
  before_action :set_rate_period, only: %i[update destroy]

  def create
    @rate_period = @loan.rate_periods.build(rate_period_params)

    if @rate_period.save
      @loan.terms_changed!(recalculate_from: @rate_period.starts_on)
      render :show, status: :created
    else
      render_record_errors(@rate_period)
    end
  end

  def update
    previous_start = @rate_period.starts_on
    if @rate_period.update(rate_period_params)
      @loan.terms_changed!(recalculate_from: [ previous_start, @rate_period.starts_on ].min)
      render :show
    else
      render_record_errors(@rate_period)
    end
  end

  def destroy
    @rate_period.destroy!
    @loan.terms_changed!(recalculate_from: @rate_period.starts_on)
    head :no_content
  end

  private
    def set_rate_period
      @rate_period = @loan.rate_periods.find(params[:id])
    end

    def rate_period_params
      typed_attributes(:rate_period,
        decimals: %i[base_rate spread floor_rate], dates: %i[starts_on], integers: %i[review_interval_months],
        booleans: %i[applies_bonuses], strings: %i[rate_kind reference_index lender_name])
    end
end
