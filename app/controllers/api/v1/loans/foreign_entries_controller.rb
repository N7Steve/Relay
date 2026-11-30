# frozen_string_literal: true

# Movements on a contract-managed loan's account that the contract does not
# account for (Loan#foreign_entries): left over from before the loan was
# managed, or written around it. They can be removed so the debt matches the
# lender's again; the contract's own entries never can.
class Api::V1::Loans::ForeignEntriesController < Api::V1::Loans::BaseController
  def destroy
    entry = @loan.contract_managed? ? @loan.foreign_entries.find(params[:id]) : raise(ActiveRecord::RecordNotFound)

    entry.destroy!
    entry.sync_account_later
    head :no_content
  end
end
