# frozen_string_literal: true

# Human-only Enable Banking browser flows for Relay web:
# - storing Enable Banking application credentials (write-only; never returned)
# - listing available ASPSPs (banks) for a country
# - initiating OAuth SCA authorization and reauthorization redirects
#
# Restricted to authenticated browser sessions (no API keys or OAuth/MCP tokens)
# and family administrators with complete family authority. Enable Banking feeds
# only the independent bank evidence layer and never alters Relay's ledger.
class Api::V1::EnableBankingController < Api::V1::BaseController
  TRUSTED_REDIRECT_HOSTS = %w[
    enablebanking.com
    api.enablebanking.com
    auth.enablebanking.com
  ].freeze

  before_action -> { authorize_scope!(:read) }, only: :aspsps
  before_action -> { authorize_scope!(:write) }, except: :aspsps
  before_action :require_web_session!
  before_action :require_family_bank_admin!
  before_action :set_item, only: %i[aspsps authorize reauthorize]

  # POST /api/v1/enable_banking/connections
  def create
    item = current_resource_owner.family.enable_banking_items.new(connection_params)
    item.name = item.name.presence || "Enable Banking"
    if item.save
      render_json(connection_summary(item), status: :created)
    else
      render_validation_error(item.errors.full_messages.to_sentence)
    end
  end

  # GET /api/v1/enable_banking/connections/:id/aspsps
  def aspsps
    ExternalAccess.require!(:bank_sync)
    return render_validation_error("Configure Enable Banking credentials first") unless @item.credentials_configured?

    country = params[:country].presence&.to_s&.upcase || @item.country_code
    response = @item.enable_banking_provider.get_aspsps(country: country)
    raw = response[:aspsps] || response["aspsps"] || []
    list = raw.map(&:with_indifferent_access)
      .sort_by { |aspsp| [ aspsp[:beta] ? 1 : 0, aspsp[:name].to_s.downcase ] }
      .map do |aspsp|
        {
          name: aspsp[:name],
          country: aspsp[:country] || country,
          logo: aspsp[:logo],
          beta: ActiveModel::Type::Boolean.new.cast(aspsp[:beta]) == true,
          psu_types: Array(aspsp[:psu_types]).map(&:to_s),
          maximum_consent_validity: aspsp[:maximum_consent_validity]
        }
      end

    render_json({ country: country, aspsps: list })
  rescue ExternalAccess::Disabled => e
    render_validation_error(e.message)
  rescue Provider::EnableBanking::EnableBankingError => e
    render_validation_error(e.message)
  end

  # POST /api/v1/enable_banking/connections/:id/authorize
  def authorize
    ExternalAccess.require!(:bank_sync)
    return render_validation_error("Configure Enable Banking credentials first") unless @item.credentials_configured?

    aspsp_name = params[:aspsp_name].to_s.strip
    return render_validation_error("Select a bank first") if aspsp_name.blank?

    psu_type = params[:psu_type].presence || "personal"
    country = params[:country_code].presence&.to_s&.upcase || @item.country_code

    target_item = if ActiveModel::Type::Boolean.new.cast(params[:new_connection])
      current_resource_owner.family.enable_banking_items.create!(
        name: aspsp_name,
        country_code: country,
        application_id: @item.application_id,
        client_certificate: @item.client_certificate,
        sync_start_date: params[:sync_start_date].presence || @item.sync_start_date
      )
    else
      @item.update!(country_code: country) if country.present? && country != @item.country_code
      @item.update!(sync_start_date: params[:sync_start_date]) if params.key?(:sync_start_date) && params[:sync_start_date].present?
      @item
    end

    target_item.update(last_psu_ip: request.remote_ip) if request.remote_ip.present?
    store_return_context

    redirect_url = target_item.begin_authorization!(
      aspsp_name: aspsp_name,
      redirect_url: helpers.enable_banking_callback_url,
      state: target_item.id,
      psu_type: psu_type,
      language: I18n.locale.to_s.split("-").first
    )

    unless valid_redirect_url?(redirect_url)
      return render_validation_error("Invalid authorization URL received from Enable Banking")
    end

    render_json({ authorization_url: redirect_url, bank_item_id: target_item.id })
  rescue ExternalAccess::Disabled, Provider::EnableBanking::EnableBankingError, ActiveRecord::RecordInvalid => e
    render_validation_error(e.message)
  end

  # POST /api/v1/enable_banking/connections/:id/reauthorize
  def reauthorize
    ExternalAccess.require!(:bank_sync)
    return render_validation_error("Configure Enable Banking credentials first") unless @item.credentials_configured?
    return render_validation_error("No bank selected for this connection") if @item.aspsp_name.blank?

    @item.update(last_psu_ip: request.remote_ip) if request.remote_ip.present?
    store_return_context

    redirect_url = @item.begin_authorization!(
      redirect_url: helpers.enable_banking_callback_url,
      state: @item.id,
      language: I18n.locale.to_s.split("-").first
    )

    unless valid_redirect_url?(redirect_url)
      return render_validation_error("Invalid authorization URL received from Enable Banking")
    end

    render_json({ authorization_url: redirect_url, bank_item_id: @item.id })
  rescue ExternalAccess::Disabled, Provider::EnableBanking::EnableBankingError => e
    render_validation_error(e.message)
  end

  private
    def require_family_bank_admin!
      return if api_access.family_admin? && api_access.complete_account_visibility?

      raise Api::Access::Forbidden, "Family administrator with complete visibility required"
    end

    def set_item
      @item = current_resource_owner.family.enable_banking_items.active.find(params[:id])
    end

    def connection_params
      params.permit(:name, :country_code, :application_id, :client_certificate, :sync_start_date)
    end

    def store_return_context
      context = {}
      context["account_id"] = params[:return_account_id].to_s if UuidFormat.valid?(params[:return_account_id])
      context["source_id"] = params[:return_source_id].to_s if UuidFormat.valid?(params[:return_source_id])
      session[:enable_banking_web_return] = context
    end

    def valid_redirect_url?(url)
      return false if url.blank?

      uri = URI.parse(url)
      return false unless uri.scheme == "https" && uri.host.present?

      TRUSTED_REDIRECT_HOSTS.any? { |host| uri.host == host || uri.host.end_with?(".#{host}") }
    rescue URI::InvalidURIError
      false
    end

    def connection_summary(item)
      {
        id: item.id,
        name: item.name,
        country_code: item.country_code,
        aspsp_name: item.aspsp_name,
        status: item.status,
        credentials_configured: item.credentials_configured?,
        session_valid: item.session_valid?,
        sync_start_date: item.sync_start_date&.iso8601
      }
    end
end
