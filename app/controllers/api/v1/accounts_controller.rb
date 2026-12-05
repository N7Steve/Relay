# frozen_string_literal: true

class Api::V1::AccountsController < Api::V1::BaseController
  include Pagy::Backend

  # Ensure proper scope authorization for read access
  before_action :ensure_read_scope

  def index
    @per_page = safe_per_page_param
    @include_sparkline = boolean_param(:include_sparkline)
    scope = boolean_param(:family_managed) ? family_managed_scope : accounts_scope

    @pagy, @accounts = pagy(
      scope.alphabetically.includes(:accountable, :household_members, :account_shares, :owner),
      page: safe_page_param,
      limit: @per_page
    )

    render :index
  rescue => e
    Rails.logger.error "AccountsController#index error: #{e.message}"
    Rails.logger.error e.backtrace.join("\n")

    render json: {
      error: "internal_server_error",
      message: "An unexpected error occurred"
    }, status: :internal_server_error
  end

  def show
    unless valid_uuid?(params[:id])
      render json: {
        error: "not_found",
        message: "Account not found"
      }, status: :not_found
      return
    end

    # Family managers also open the accounts they manage from the Family section.
    @account = reachable_scope.find(params[:id])

    render :show
  rescue ActiveRecord::RecordNotFound
    render json: {
      error: "not_found",
      message: "Account not found"
    }, status: :not_found
  rescue => e
    Rails.logger.error "AccountsController#show error: #{e.message}"
    Rails.logger.error e.backtrace.join("\n")

    render json: {
      error: "internal_server_error",
      message: "An unexpected error occurred"
    }, status: :internal_server_error
  end

  private

    def ensure_read_scope
      authorize_scope!(:read)
    end

    def accounts_scope
      scope = current_resource_owner.family.accounts
                                    .accessible_by(current_resource_owner)
                                    .includes(:accountable, account_providers: :provider)
                                    .with_attached_logo.with_attached_custom_logo
      include_disabled_accounts? ? scope : scope.visible
    end

    def include_disabled_accounts?
      boolean_param(:include_disabled)
    end

    # Other members' accounts a family manager (super admin) manages, as in the
    # classic Family sidebar section. Empty for everyone else.
    def family_managed_scope
      current_resource_owner.family.accounts.family_managed_by(current_resource_owner).navigation_visible
                            .includes(:accountable, account_providers: :provider)
                            .with_attached_logo.with_attached_custom_logo
    end

    def reachable_scope
      scope = current_resource_owner.family.accounts.reachable_by(current_resource_owner)
                                    .includes(:accountable, account_providers: :provider)
      include_disabled_accounts? ? scope : scope.visible
    end

    def boolean_param(name)
      ActiveModel::Type::Boolean.new.cast(params[name]) || false
    end
end
