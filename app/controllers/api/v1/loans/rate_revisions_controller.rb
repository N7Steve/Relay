# frozen_string_literal: true

# A recorded revision is edited only to bring it in line with the lender's
# notice; saving it marks it confirmed, and recalculations never touch it
# again. Deleting one lets it be recorded again from the current terms.
# See Loans::RateRevisionsController.
class Api::V1::Loans::RateRevisionsController < Api::V1::Loans::BaseController
  before_action :set_rate_revision

  def update
    if @rate_revision.update(rate_revision_params.merge(status: "confirmed"))
      @loan.reload
      @loan.sync_scheduled_payments!
      @account.sync_later
      render :show
    else
      render_record_errors(@rate_revision)
    end
  end

  def destroy
    @rate_revision.destroy!
    @loan.terms_changed!
    head :no_content
  end

  private
    def set_rate_revision
      @rate_revision = @loan.rate_revisions.find(params[:id])
    end

    def rate_revision_params
      attributes = typed_attributes(:rate_revision, decimals: %i[rate index_value])
      # A fixed revision has no index value to correct.
      attributes.delete(:index_value) unless @rate_revision.variable?
      attributes
    end
end
