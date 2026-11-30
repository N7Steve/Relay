# frozen_string_literal: true

# Extra repayments recorded from the loan (Loan::PrepaymentRecorder): the
# contractual choice and, with a source account, the transfer that moved the
# money. A contract-managed loan requires the source account; removing a
# prepayment there removes its transfer too. See Loans::PrepaymentsController.
class Api::V1::Loans::PrepaymentsController < Api::V1::Loans::BaseController
  def create
    attributes = typed_attributes(:prepayment, decimals: %i[amount fee], dates: %i[paid_on], strings: %i[mode notes source_account_id])
    source = attributes.delete(:source_account_id)
    source_account = source && source_accounts.find_by(id: source)
    raise Api::Input::Invalid, "source_account_id is not an account you can pay from" if source && source_account.nil?

    @prepayment = Loan::PrepaymentRecorder.new(@loan, source_account: source_account).record(**attributes)

    if @prepayment.persisted?
      render :show, status: :created
    else
      render_record_errors(@prepayment)
    end
  end

  def destroy
    Loan::PrepaymentRecorder.new(@loan).remove(@loan.prepayments.find(params[:id]))
    @loan.terms_changed!
    head :no_content
  end

  private
    # Accounts the user can move money out of, other than the loan itself.
    def source_accounts
      Loan::WriteOptions.new(@loan, user: current_resource_owner).source_accounts
    end
end
