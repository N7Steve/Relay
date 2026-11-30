# frozen_string_literal: true

# A loan's bonuses: points off the rate while a product is held. A change
# moves only the revisions not recorded yet. See Loans::RateBonusesController.
class Api::V1::Loans::RateBonusesController < Api::V1::Loans::BaseController
  before_action :set_rate_bonus, only: %i[update destroy]

  def create
    @rate_bonus = @loan.rate_bonuses.build({ active: true, kind: "other" }.merge(rate_bonus_params))

    if @rate_bonus.save
      @loan.terms_changed!
      render :show, status: :created
    else
      render_record_errors(@rate_bonus)
    end
  end

  def update
    if @rate_bonus.update(rate_bonus_params)
      @loan.terms_changed!
      render :show
    else
      render_record_errors(@rate_bonus)
    end
  end

  def destroy
    @rate_bonus.destroy!
    @loan.terms_changed!
    head :no_content
  end

  private
    def set_rate_bonus
      @rate_bonus = @loan.rate_bonuses.find(params[:id])
    end

    def rate_bonus_params
      typed_attributes(:rate_bonus, decimals: %i[points annual_cost], booleans: %i[active], strings: %i[name kind])
    end
end
