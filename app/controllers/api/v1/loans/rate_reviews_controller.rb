# frozen_string_literal: true

# Records the revisions that are due now, without waiting for the daily job.
# With `recalculate`, every calculated (not confirmed) revision is first
# dropped and recorded again from the current periods, bonuses and index
# values. See Loans::RateReviewsController.
class Api::V1::Loans::RateReviewsController < Api::V1::Loans::BaseController
  def create
    recalculate = ActiveModel::Type::Boolean.new.cast(params[:recalculate]) == true
    @loan.terms_changed!(recalculate_from: recalculate ? @loan.origination_date : nil)

    render_json({ recalculated: recalculate, revisions: @loan.rate_revisions.reload.count })
  end
end
