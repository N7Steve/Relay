class AccountHouseholdContributionsController < ApplicationController
  def create
    account = Current.user.accessible_accounts.find(params[:account_id])
    return deny(account) unless can_write?(account)
    return redirect_back_or_to account_household_path(account) if unchecking?

    entry = HouseholdContribution.unrecorded_inflows_for(account).find_by!(entryable_id: params.dig(:household_contribution, :inflow_transaction_id))
    contribution = account.household_contributions.new(contribution_params(account).merge(inflow_transaction: entry.transaction))
    save_and_redirect(contribution, account, notice: t(".success"))
  end

  def record_suggested
    account = Current.user.accessible_accounts.find(params[:account_id])
    return deny(account) unless can_write?(account)

    period = Period.calendar_month(params[:month])
    recorded = HouseholdContribution.record_suggested!(account, period: period)
    recorded.flat_map(&:legs).each { |transaction| transaction.entry.sync_account_later }
    redirect_to account_household_path(account, month: params[:month].presence), notice: t(".success", count: recorded.size)
  end

  def update
    contribution = find_contribution
    return deny(contribution.account) unless can_write?(contribution.account)
    return remove(contribution) if unchecking?

    contribution.assign_attributes(contribution_params(contribution.account))
    save_and_redirect(contribution, contribution.account, notice: t(".success"))
  end

  def destroy
    contribution = find_contribution
    return deny(contribution.account) unless can_write?(contribution.account)
    remove(contribution)
  end

  private
    def unchecking?
      params.dig(:household_contribution, :enabled) == "0"
    end

    def remove(contribution)
      contribution.destroy!
      contribution.inflow_transaction.entry.sync_account_later
      redirect_back_or_to account_household_path(contribution.account), notice: t("account_household_contributions.destroy.success")
    end

    def find_contribution
      HouseholdContribution.where(account_id: Current.user.accessible_accounts.select(:id)).find(params[:id])
    end

    def can_write?(account)
      account.permission_for(Current.user).in?(%i[owner full_control])
    end

    def deny(account)
      redirect_to account_household_path(account), alert: t("account_households.update.not_allowed")
    end

    def contribution_params(account)
      permitted = params.require(:household_contribution).permit(:contributor_id, :purpose, :notes, :funded_transaction_id)
      attrs = permitted.slice(:purpose, :notes).to_h
      attrs[:contributor] = account.household_members.find_by(user_id: permitted[:contributor_id])&.user if permitted.key?(:contributor_id)
      if permitted.key?(:funded_transaction_id)
        funded_id = permitted[:funded_transaction_id].presence
        attrs[:funded_transaction] = funded_id && account.transactions.find(funded_id)
      end
      attrs
    end

    def save_and_redirect(contribution, account, notice:)
      if contribution.save
        contribution.legs.each { |transaction| transaction.entry.sync_account_later }
        redirect_back_or_to account_household_path(account), notice: notice
      else
        redirect_back_or_to account_household_path(account), alert: contribution.errors.full_messages.to_sentence
      end
    end
end
