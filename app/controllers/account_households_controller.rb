class AccountHouseholdsController < ApplicationController
  before_action :set_account

  def show
    if Current.user.household_accounts.exists?(@account.id) && !params[:setup]
      account_id = @account.id unless @account.mortgage_loan?
      return redirect_to household_path(account_id: account_id, month: params[:month].presence)
    end
    raise ActiveRecord::RecordNotFound unless can_write?

    @eligible_users = eligible_users
  end

  def update
    return redirect_to(account_household_path(@account), alert: t(".not_allowed")) unless can_write?

    eligible_ids = eligible_users.map(&:id)
    rows = member_params.select { |row| ActiveModel::Type::Boolean.new.cast(row[:selected]) && eligible_ids.include?(row[:user_id]) }
      .map { |row| { user_id: row[:user_id], share_weight: row[:share_weight].presence&.to_i || 1 } }
    @account.replace_household_members!(rows)
    redirect_to account_household_path(@account), notice: t(".success")
  rescue ArgumentError, ActiveRecord::RecordInvalid
    redirect_to account_household_path(@account, setup: true), alert: t(".invalid")
  end

  private
    def set_account
      @account = Current.user.accessible_accounts.find(params[:account_id])
    end

    def can_write?
      @account.permission_for(Current.user).in?(%i[owner full_control])
    end

    def eligible_users
      Current.family.users.where(id: [ @account.owner_id, *@account.account_shares.pluck(:user_id), *@account.household_members.pluck(:user_id) ].compact).order(:created_at, :id).to_a
    end

    def member_params
      params.fetch(:household, {}).permit(members: [ :user_id, :selected, :share_weight ]).fetch(:members, {}).values
    end
end
