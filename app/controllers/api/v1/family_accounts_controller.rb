# frozen_string_literal: true

# The Family section for the Relay web app: a family manager (super admin)
# sees the other members and the accounts they manage, without those accounts
# joining their own finances. Same scope and preference as the classic page.
class Api::V1::FamilyAccountsController < Api::V1::BaseController
  before_action -> { authorize_scope!(:read) }, only: :show
  before_action -> { authorize_scope!(:read_write) }, only: :update
  before_action :require_family_manager!

  def show
    load_family
    render :show
  end

  def update
    value = params[:show_family_accounts]
    unless [ true, false, "true", "false" ].include?(value)
      return render_validation_error("show_family_accounts must be true or false")
    end

    current_resource_owner.update_show_family_accounts!(value)
    load_family
    render :show
  end

  private
    def require_family_manager!
      return if current_resource_owner&.family_manager?

      render json: { error: "forbidden", message: "Only family managers can manage the family's accounts" }, status: :forbidden
    end

    def load_family
      @user = current_resource_owner
      @include_sparkline = true
      accounts = @user.family_managed_accounts.visible
        .includes(:accountable, :household_members, :account_shares, :owner, account_providers: :provider)
        .with_attached_logo.with_attached_custom_logo
        .alphabetically.to_a
      @accounts_by_owner_id = accounts.group_by(&:owner_id)
      @members = @user.family.users.where.not(id: @user.id).to_a.sort_by { |member| member.display_name.downcase }
    end
end
