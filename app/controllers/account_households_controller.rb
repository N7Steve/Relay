class AccountHouseholdsController < ApplicationController
  before_action :set_account

  def show
    @period = household_period
    @eligible_users = eligible_users
    @can_write = can_write?
    return unless @account.household?

    @report = @account.household_report(period: @period)
    @contributions = @account.household_contributions.chronological
      .includes(:contributor, :funded_transaction, inflow_transaction: :entry)
      .where(entries: { date: @period.start_date..@period.end_date })
    @candidates = HouseholdContribution.candidates_for(@account).includes(:entryable).order(date: :desc, id: :asc).limit(50)
  end

  def update
    return redirect_to(account_household_path(@account), alert: t(".not_allowed")) unless can_write?

    eligible_ids = eligible_users.map(&:id)
    rows = member_params.select { |row| ActiveModel::Type::Boolean.new.cast(row[:selected]) && eligible_ids.include?(row[:user_id]) }
      .map { |row| { user_id: row[:user_id], share_weight: row[:share_weight].presence&.to_i || 1 } }
    @account.replace_household_members!(rows)
    redirect_to account_household_path(@account), notice: t(".success")
  rescue ArgumentError, ActiveRecord::RecordInvalid
    redirect_to account_household_path(@account), alert: t(".invalid")
  end

  private
    def set_account
      @account = Current.user.accessible_accounts.find(params[:account_id])
    end

    def can_write?
      @account.permission_for(Current.user).in?(%i[owner full_control])
    end

    def eligible_users
      Current.family.users.where(id: [ @account.owner_id, *@account.account_shares.pluck(:user_id) ].compact).order(:created_at, :id).to_a
    end

    def household_period
      month = begin
        Date.iso8601(params[:month].to_s)
      rescue Date::Error
        Date.current
      end
      Period.custom(start_date: month.beginning_of_month, end_date: month.end_of_month)
    end

    def member_params
      params.fetch(:household, {}).permit(members: [ :user_id, :selected, :share_weight ]).fetch(:members, {}).values
    end
end
