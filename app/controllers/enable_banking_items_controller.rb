class EnableBankingItemsController < ApplicationController
  include EnableBankingItems::MapsHelper
  before_action :set_enable_banking_item, only: [ :update, :destroy, :sync, :select_bank, :authorize, :reauthorize, :setup_accounts, :complete_account_setup, :new_connection ]
  before_action :require_admin!, only: [ :new, :create, :link_accounts, :select_existing_account, :link_existing_account, :update, :destroy, :sync, :select_bank, :authorize, :reauthorize, :setup_accounts, :complete_account_setup, :new_connection ]
  skip_before_action :verify_authenticity_token, only: [ :callback ]

  def new
    @enable_banking_item = Current.family.enable_banking_items.build
  end

  def create
    @enable_banking_item = Current.family.enable_banking_items.build(enable_banking_item_params)
    @enable_banking_item.name ||= "Enable Banking Connection"

    if @enable_banking_item.save
      redirect_to settings_providers_path, notice: t(".success"), status: :see_other
    else
      render_provider_panel("enable_banking", alert: @enable_banking_item.errors.full_messages.join(", "))
    end
  end

  def update
    if @enable_banking_item.update(enable_banking_item_params)
      render_provider_panel("enable_banking", notice: t(".success"), enable_banking_items: Current.family.enable_banking_items.ordered)
    else
      render_provider_panel("enable_banking", alert: @enable_banking_item.errors.full_messages.join(", "))
    end
  end

  def destroy
    # Ensure we detach provider links before scheduling deletion
    begin
      @enable_banking_item.unlink_all!(dry_run: false)
    rescue => e
      Rails.logger.warn("Enable Banking unlink during destroy failed: #{e.class} - #{e.message}")
    end
    @enable_banking_item.revoke_session
    @enable_banking_item.destroy_later
    redirect_to settings_providers_path, notice: t(".success", default: "Scheduled Enable Banking connection for deletion.")
  end

  def sync
    unless @enable_banking_item.syncing?
      @enable_banking_item.sync_later
    end
    if provider_panel_form?
      return render_provider_panel("enable_banking", notice: t("settings.providers.sync_provider_in_progress"),
                                   enable_banking_items: Current.family.enable_banking_items.ordered)
    end

    respond_to do |format|
      format.html { redirect_back_or_to accounts_path }
      format.json { head :ok }
    end
  end

  # Show bank selection page
  def select_bank
    unless @enable_banking_item.credentials_configured?
      redirect_to settings_providers_path, alert: t(".credentials_required", default: "Please configure your Enable Banking credentials first.")
      return
    end

    @new_connection = params[:new_connection] == "true"

    begin
      provider = @enable_banking_item.enable_banking_provider
      response = provider.get_aspsps(country: @enable_banking_item.country_code)
      raw_aspsps = response[:aspsps] || response["aspsps"] || []

      # Sort: non-beta alphabetically, then beta alphabetically
      @aspsps = raw_aspsps.map(&:with_indifferent_access).sort_by { |a| [ a[:beta] ? 1 : 0, a[:name].to_s.downcase ] }
    rescue Provider::EnableBanking::EnableBankingError => e
      Rails.logger.error "Enable Banking API error in select_bank: #{e.message}"
      @error_message = e.message
      @aspsps = []
    end

    render layout: false
  end

  # Initiate authorization for a selected bank
  def authorize
    aspsp_name = params[:aspsp_name]
    psu_type   = params[:psu_type].presence || "personal"

    unless aspsp_name.present?
      redirect_to settings_providers_path, alert: t(".bank_required", default: "Please select a bank.")
      return
    end

    begin
      target_item = if params[:new_connection] == "true"
        Current.family.enable_banking_items.create!(
          name: "Enable Banking Connection",
          country_code: @enable_banking_item.country_code,
          application_id: @enable_banking_item.application_id,
          client_certificate: @enable_banking_item.client_certificate
        )
      else
        @enable_banking_item
      end

      # Capture PSU IP for use in background sync PSU headers
      target_item.update(last_psu_ip: request.remote_ip) if request.remote_ip.present?

      language = I18n.locale.to_s.split("-").first

      # begin_authorization! re-fetches ASPSP metadata and auto-selects the best
      # auth method (REDIRECT > DECOUPLED > EMBEDDED). Decoupled/MFA banks proceed
      # through Enable Banking's hosted SCA page rather than being blocked.
      redirect_url = target_item.begin_authorization!(
        aspsp_name: aspsp_name,
        redirect_url: enable_banking_callback_url,
        state: target_item.id,
        psu_type: psu_type,
        language: language
      )

      safe_redirect_to_enable_banking(
        redirect_url,
        fallback_path: settings_providers_path,
        fallback_alert: t(".invalid_redirect", default: "Invalid authorization URL received. Please try again.")
      )
    rescue Provider::EnableBanking::EnableBankingError => e
      if e.message.include?("REDIRECT_URI_NOT_ALLOWED")
        Rails.logger.error "Enable Banking redirect URI not allowed: #{e.message}"
        redirect_to settings_providers_path, alert: t(".redirect_uri_not_allowed",
          default: "Redirect not allowed. Configure `%{callback_url}` in your Enable Banking application settings.",
          callback_url: enable_banking_callback_url)
      else
        Rails.logger.error "Enable Banking authorization error: #{e.message}"
        redirect_to settings_providers_path, alert: t(".authorization_failed",
          default: "Failed to start authorization: %{message}", message: e.message)
      end
    rescue => e
      Rails.logger.error "Unexpected error in authorize: #{e.class}: #{e.message}"
      redirect_to settings_providers_path, alert: t(".unexpected_error", default: "An unexpected error occurred. Please try again.")
    end
  end

  # Handle OAuth callback from Enable Banking
  def callback
    code = params[:code]
    state = params[:state]
    error = params[:error]
    error_description = params[:error_description]
    web_return = session.delete(:enable_banking_web_return)

    if error.present?
      Rails.logger.error "Enable Banking callback error: #{error} - #{error_description}"
      redirect_after_callback(
        web_return: web_return,
        error: t(".authorization_error", default: "Authorization failed: %{error}", error: error_description || error)
      )
      return
    end

    unless code.present? && state.present?
      redirect_after_callback(web_return: web_return, error: t(".invalid_callback", default: "Invalid callback parameters."))
      return
    end

    enable_banking_item = Current.family.enable_banking_items.find_by(id: state)

    unless enable_banking_item.present?
      redirect_after_callback(web_return: web_return, error: t(".item_not_found", default: "Connection not found."))
      return
    end

    # Refresh PSU IP on callback (user's browser is present here)
    enable_banking_item.update(last_psu_ip: request.remote_ip) if request.remote_ip.present?

    begin
      enable_banking_item.complete_authorization(code: code)

      # Only sync immediately if bank evidence sources are already attached
      # (e.g. reauthorization); new connections let the user pick which bank
      # account to associate with an existing Relay account first.
      enable_banking_item.sync_later if enable_banking_item.bank_evidence_sources.exists?

      redirect_after_callback(web_return: web_return, item: enable_banking_item)
    rescue Provider::EnableBanking::EnableBankingError => e
      Rails.logger.error "Enable Banking session creation error: #{e.message}"
      redirect_after_callback(
        web_return: web_return,
        item: enable_banking_item,
        error: t(".session_failed", default: "Failed to complete authorization: %{message}", message: e.message)
      )
    rescue => e
      Rails.logger.error "Unexpected error in callback: #{e.class}: #{e.message}"
      redirect_after_callback(
        web_return: web_return,
        item: enable_banking_item,
        error: t(".unexpected_error", default: "An unexpected error occurred. Please try again.")
      )
    end
  end

  # Show bank selection for a new connection using credentials from an existing item
  # Does NOT create a new item - that happens in authorize when user selects a bank
  def new_connection
    # Redirect to select_bank with a flag indicating this is for a new connection
    redirect_to select_bank_enable_banking_item_path(@enable_banking_item, new_connection: true), data: { turbo_frame: "modal" }
  end

  # Re-authorize an expired session
  def reauthorize
    begin
      language = I18n.locale.to_s.split("-").first

      # Route through the shared path so reauthorization re-selects the same auth
      # method (decoupled banks included) instead of falling back to a default.
      redirect_url = @enable_banking_item.begin_authorization!(
        redirect_url: enable_banking_callback_url,
        state: @enable_banking_item.id,
        language: language
      )

      safe_redirect_to_enable_banking(
        redirect_url,
        fallback_path: settings_providers_path,
        fallback_alert: t(".invalid_redirect", default: "Invalid authorization URL received. Please try again.")
      )
    rescue Provider::EnableBanking::EnableBankingError => e
      Rails.logger.error "Enable Banking reauthorization error: #{e.message}"
      redirect_to settings_providers_path, alert: t(".reauthorization_failed",
        default: "Failed to re-authorize: %{message}", message: e.message)
    end
  end

  # Legacy ledger-account creation routes now redirect to Relay web Bank Evidence,
  # because Enable Banking acts exclusively as a bank evidence provider and never
  # creates Relay accounts or modifies ledger entries/balances.
  def link_accounts
    redirect_to "/settings?section=bank_evidence", notice: t(".evidence_only", default: "Enable Banking connects as bank evidence from Relay web without creating new accounts."), status: :see_other
  end

  def setup_accounts
    redirect_to "/settings?section=bank_evidence&bank_item=#{@enable_banking_item.id}", status: :see_other
  end

  def complete_account_setup
    if params[:sync_start_date].present?
      @enable_banking_item.update!(sync_start_date: params[:sync_start_date])
    end
    redirect_to "/settings?section=bank_evidence&bank_item=#{@enable_banking_item.id}", status: :see_other
  end

  def select_existing_account
    @account = Current.family.accounts.find(params[:account_id])
    redirect_to "/settings?section=bank_evidence&account_id=#{@account.id}", status: :see_other
  end

  def link_existing_account
    @account = Current.family.accounts.find(params[:account_id])
    enable_banking_account = EnableBankingAccount.find(params[:enable_banking_account_id])

    unless enable_banking_account.enable_banking_item.present? &&
           Current.family.enable_banking_items.include?(enable_banking_account.enable_banking_item)
      redirect_to account_path(@account), alert: t("enable_banking_items.link_existing_account.errors.invalid_enable_banking_account")
      return
    end

    source = enable_banking_account.attach_to_account!(@account, owner: Current.user)
    enable_banking_account.enable_banking_item.update!(pending_account_setup: false)
    redirect_to "/bank-evidence/#{source.id}", notice: t("enable_banking_items.link_existing_account.success"), status: :see_other
  rescue ActiveRecord::RecordInvalid => e
    redirect_to account_path(@account), alert: e.message
  end

  private

    def set_enable_banking_item
      @enable_banking_item = Current.family.enable_banking_items.find(params[:id])
    end

    def enable_banking_item_params
      params.require(:enable_banking_item).permit(
        :name,
        :sync_start_date,
        :country_code,
        :application_id,
        :client_certificate
      )
    end

    def enable_banking_callback_url
      helpers.enable_banking_callback_url
    end

    def redirect_after_callback(web_return:, item: nil, error: nil)
      if web_return.is_a?(Hash) || request.port == WebFrontend.port
        source_id = web_return&.dig("source_id")
        account_id = web_return&.dig("account_id")
        if source_id.present?
          query = error ? { bank_error: error } : { bank_reauthorized: "1" }
          redirect_to "/bank-evidence/#{source_id}?#{query.to_query}", allow_other_host: false
        else
          query = { section: "bank_evidence" }
          query[:bank_item] = item.id if item
          query[:account_id] = account_id if account_id.present?
          if error
            query[:bank_error] = error
          else
            query[:bank_authorized] = "1"
          end
          redirect_to "/settings?#{query.to_query}", allow_other_host: false
        end
      elsif error
        redirect_to settings_providers_path, alert: error
      else
        redirect_to "/settings?section=bank_evidence&bank_item=#{item&.id}&bank_authorized=1", notice: t(".success", default: "Successfully connected to your bank.")
      end
    end

    # Validate redirect URLs from Enable Banking API to prevent open redirect attacks
    # Only allows HTTPS URLs from trusted Enable Banking domains
    TRUSTED_ENABLE_BANKING_HOSTS = %w[
      enablebanking.com
      api.enablebanking.com
      auth.enablebanking.com
    ].freeze

    def valid_enable_banking_redirect_url?(url)
      return false if url.blank?

      begin
        uri = URI.parse(url)

        # Must be HTTPS
        return false unless uri.scheme == "https"

        # Host must be present
        return false if uri.host.blank?

        # Check if host matches or is a subdomain of trusted domains
        TRUSTED_ENABLE_BANKING_HOSTS.any? do |trusted_host|
          uri.host == trusted_host || uri.host.end_with?(".#{trusted_host}")
        end
      rescue URI::InvalidURIError => e
        Rails.logger.warn("Enable Banking invalid redirect URL: #{url.inspect} - #{e.message}")
        false
      end
    end

    def safe_redirect_to_enable_banking(redirect_url, fallback_path:, fallback_alert:)
      if valid_enable_banking_redirect_url?(redirect_url)
        redirect_to redirect_url, allow_other_host: true
      else
        Rails.logger.warn("Enable Banking redirect blocked - invalid URL: #{redirect_url.inspect}")
        redirect_to fallback_path, alert: fallback_alert
      end
    end
end
