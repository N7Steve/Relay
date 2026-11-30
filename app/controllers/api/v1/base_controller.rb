# frozen_string_literal: true

class Api::V1::BaseController < ApplicationController
  include Doorkeeper::Rails::Helpers

  InvalidFilterError = Class.new(StandardError)

  class << self
    def valid_uuid?(value)
      UuidFormat.valid?(value)
    end
  end

  # Skip regular session-based authentication for API
  skip_authentication

  # Skip CSRF protection for API endpoints
  skip_before_action :verify_authenticity_token

  # Skip onboarding requirements for API endpoints
  skip_before_action :require_onboarding

  # Force JSON format for all API requests
  before_action :force_json_format
  # Use our custom authentication that supports both OAuth and API keys
  before_action :authenticate_request!
  # Localize registers this before API authentication in ApplicationController.
  # Resolve the family zone only after the API identity has populated Current.
  skip_around_action :switch_timezone
  around_action :switch_timezone
  before_action :check_api_key_rate_limit
  before_action :log_api_access


  # Override Doorkeeper's default behavior to return JSON instead of redirecting
  def doorkeeper_unauthorized_render_options(error: nil)
    { json: { error: "unauthorized", message: "Access token is invalid, expired, or missing" } }
  end

  # Error handling for common API errors
  rescue_from ActiveRecord::RecordNotFound, with: :handle_not_found
  rescue_from Doorkeeper::Errors::DoorkeeperError, with: :handle_unauthorized
  rescue_from ActionController::ParameterMissing, with: :handle_bad_request
  rescue_from InvalidFilterError, with: :handle_invalid_filter
  rescue_from Api::Input::Invalid, with: :handle_invalid_filter
  rescue_from Api::Access::Forbidden, with: :handle_forbidden
  rescue_from Money::ConversionError, with: :handle_missing_conversion

  private

    # Force JSON format for all API requests
    def force_json_format
      request.format = :json
      response.headers["Cache-Control"] = "private, no-store"
    end

    # Authenticate using OAuth, an API key or the Relay web session cookie
    def authenticate_request!
      Current.session = nil
      return if authenticate_oauth
      return if performed?
      return if authenticate_api_key
      return if performed?
      return if authenticate_web_session
      render_unauthorized unless performed?
    end

    # The Relay web app (web/) calls the API from the browser with the same
    # signed session cookie as the classic interface. Explicit credentials
    # always win, and writes need the session's CSRF token.
    def authenticate_web_session
      return false if request.headers["Authorization"].present? || request.headers["X-Api-Key"].present?

      session_record = find_session_by_cookie
      return false unless session_record

      unless verified_request?
        render_json({ error: "invalid_csrf_token", message: "The request is missing a valid CSRF token" }, status: :forbidden)
        return false
      end

      Current.session = session_record
      end_impersonation_if_target_inactive!
      @web_session = session_record
      @current_user = web_session_user(session_record)
      @authentication_method = :web_session
      true
    end

    # Try OAuth authentication first
    def authenticate_oauth
      return false unless request.headers["Authorization"].present?

      # Manually verify the token (bypassing doorkeeper_authorize! which had scope issues)
      token_string = request.authorization.to_s.match(/\ABearer ([^\s]+)\z/i)&.captures&.first
      access_token = Doorkeeper::AccessToken.by_token(token_string)

      # Check token validity and scope (read_write includes read access)
      has_sufficient_scope = access_token&.scopes&.include?("read") || access_token&.scopes&.include?("read_write")

      unless access_token&.accessible? && has_sufficient_scope && access_token.mcp_resource.blank?
        render_json({ error: "unauthorized", message: "Access token is invalid, expired, or missing required scope" }, status: :unauthorized)
        return false
      end

      # Set the doorkeeper_token for compatibility
      @_doorkeeper_token = access_token

      if doorkeeper_token&.resource_owner_id
        @current_user = User.find_by(id: doorkeeper_token.resource_owner_id)

        # If user doesn't exist, the token is invalid (user was deleted)
        unless @current_user
          Rails.logger.warn "API OAuth Token Invalid: Access token resource_owner_id #{doorkeeper_token.resource_owner_id} does not exist"
          render_json({ error: "unauthorized", message: "Access token is invalid - user not found" }, status: :unauthorized)
          return false
        end

        unless @current_user.active?
          render_json({ error: "unauthorized", message: "Account has been deactivated" }, status: :unauthorized)
          return false
        end
      else
        Rails.logger.warn "API OAuth Token Invalid: Access token missing resource_owner_id"
        render_json({ error: "unauthorized", message: "Access token is invalid - missing resource owner" }, status: :unauthorized)
        return false
      end

      @authentication_method = :oauth
      setup_current_context_for_api
      true
    rescue Doorkeeper::Errors::DoorkeeperError => e
      Rails.logger.warn "API OAuth Error: #{e.message}"
      false
    end

    # Try API key authentication
    def authenticate_api_key
      api_key_value = request.headers["X-Api-Key"]
      return false unless api_key_value

      @api_key = ApiKey.find_by_value(api_key_value)
      return false unless @api_key && @api_key.active?

      @current_user = @api_key.user
      unless @current_user.active?
        render_json({ error: "unauthorized", message: "Account has been deactivated" }, status: :unauthorized)
        return false
      end

      @api_key.update_last_used!
      @authentication_method = :api_key
      @rate_limiter = ApiRateLimiter.limit(@api_key)
      setup_current_context_for_api
      true
    end

    # Check rate limits for API key authentication
    def check_api_key_rate_limit
      return unless @authentication_method == :api_key && @rate_limiter

      if @rate_limiter.rate_limit_exceeded?
        usage_info = @rate_limiter.usage_info
        render_rate_limit_exceeded(usage_info)
        return false
      end

      # Increment request count for successful API key requests
      @rate_limiter.increment_request_count!

      # Add rate limit headers to response
      add_rate_limit_headers(@rate_limiter.usage_info)
    end

    # Render rate limit exceeded response
    def render_rate_limit_exceeded(usage_info)
      response.headers["X-RateLimit-Limit"] = usage_info[:rate_limit].to_s
      response.headers["X-RateLimit-Remaining"] = "0"
      response.headers["X-RateLimit-Reset"] = usage_info[:reset_time].to_s
      response.headers["Retry-After"] = usage_info[:reset_time].to_s

      Rails.logger.warn "API Rate Limit Exceeded: API Key #{@api_key.name} (User: #{@current_user.email}) - #{usage_info[:current_count]}/#{usage_info[:rate_limit]} requests"

      render_json({
        error: "rate_limit_exceeded",
        message: "Rate limit exceeded. Try again in #{usage_info[:reset_time]} seconds.",
        details: {
          limit: usage_info[:rate_limit],
          current: usage_info[:current_count],
          reset_in_seconds: usage_info[:reset_time]
        }
      }, status: :too_many_requests)
    end

    # Add rate limit headers to successful responses
    def add_rate_limit_headers(usage_info)
      response.headers["X-RateLimit-Limit"] = usage_info[:rate_limit].to_s
      response.headers["X-RateLimit-Remaining"] = usage_info[:remaining].to_s
      response.headers["X-RateLimit-Reset"] = usage_info[:reset_time].to_s
    end

    # Render unauthorized response
    def render_unauthorized
      render_json({ error: "unauthorized", message: "Access token or API key is invalid, expired, or missing" }, status: :unauthorized)
    end

    # Returns the user that owns the access token or API key
    def current_resource_owner
      @current_user
    end

    # Get current scopes from either authentication method
    def current_scopes
      case @authentication_method
      when :oauth
        doorkeeper_token&.scopes&.to_a || []
      when :api_key
        @api_key&.scopes || []
      when :web_session
        Api::Access::WEB_SESSION_SCOPES
      else
        []
      end
    end

    # Check if the current authentication has the required scope
    # Implements hierarchical scope checking where read_write includes read access
    def authorize_scope!(required_scope)
      scopes = current_scopes

      case required_scope.to_s
      when "read"
        # Read access requires either "read" or "read_write" scope
        has_access = scopes.include?("read") || scopes.include?("read_write")
      when "write"
        # Write access requires "read_write" scope
        has_access = scopes.include?("read_write")
      else
        # For any other scope, check exact match (backward compatibility)
        has_access = scopes.include?(required_scope.to_s)
      end

      unless has_access
        Rails.logger.warn "API Insufficient Scope: User #{current_resource_owner&.email} attempted to access #{required_scope} but only has #{scopes}"
        render_json({ error: "insufficient_scope", message: "This action requires the '#{required_scope}' scope" }, status: :forbidden)
        return false
      end
      true
    end

    def ensure_read_scope
      authorize_scope!(:read)
    end

    def web_session_credential
      @web_session if @authentication_method == :web_session
    end

    # Mirrors the Current model: an impersonation acts as its target.
    def web_session_user(session_record)
      session_record.active_impersonator_session&.impersonated || session_record.user
    end

    def api_access
      @api_access ||= Api::Access.new(user: current_resource_owner, scopes: current_scopes, credential: @api_key || doorkeeper_token || web_session_credential)
    end
    helper_method :api_access

    # Flows that classic Relay keeps for a person in the browser (creating
    # credentials, approving agent proposals) are open to the Relay web
    # session only, never to API keys or OAuth tokens.
    def require_web_session!
      return if @authentication_method == :web_session

      raise Api::Access::Forbidden, "This operation is only available from the Relay web app"
    end

    def require_api_family_admin!
      raise Api::Access::Forbidden, "This family-wide operation requires a family administrator" unless api_access.family_admin?
    end

    def require_complete_api_family_admin!
      unless api_access.family_admin? && api_access.complete_account_visibility?
        raise Api::Access::Forbidden, "This family-wide operation requires a family administrator with complete account visibility"
      end
    end

    def validate_api_references!(attributes)
      family = current_resource_owner.family
      { category_id: family.categories, merchant_id: family.available_merchants_for(current_resource_owner), tag_ids: family.personal_tags_for(current_resource_owner) }.each do |key, scope|
        next unless attributes.key?(key)

        ids = Array(attributes[key]).compact_blank.map(&:to_s).uniq
        unless ids.all? { |id| valid_uuid?(id) } && scope.where(id: ids).distinct.count == ids.length
          raise Api::Input::Invalid, "#{key} contains an unavailable reference"
        end
      end
    end

    # Let Rails' common handlers keep client errors out of legacy broad rescues.
    def api_client_error?(error)
      error.is_a?(ActiveRecord::RecordNotFound) || error.is_a?(ActionController::ParameterMissing) ||
        error.is_a?(Api::Input::Invalid) || error.is_a?(Api::Access::Forbidden) || error.is_a?(Money::ConversionError)
    end

    # Consistent JSON response method
    def render_json(data, status: :ok)
      render json: data, status: status
    end

    def valid_uuid?(value)
      self.class.valid_uuid?(value)
    end

    def safe_page_param
      page = params[:page].to_i
      page > 0 ? page : 1
    end

    def safe_per_page_param
      per_page = params[:per_page].to_i
      case per_page
      when 1..100   then per_page
      when (101..)  then 100
      else               25
      end
    end

    def render_validation_error(message)
      render_json({
        error: "validation_failed",
        message: message,
        errors: [ message ]
      }, status: :unprocessable_entity)
    end

    # Error handlers
    def handle_not_found(exception)
      Rails.logger.warn "API Record Not Found: #{exception.message}"
      render_json({ error: "record_not_found", message: "The requested resource was not found" }, status: :not_found)
    end

    def handle_unauthorized(exception)
      Rails.logger.warn "API Unauthorized: #{exception.message}"
      render_json({ error: "unauthorized", message: "Access token is invalid or expired" }, status: :unauthorized)
    end

    def handle_bad_request(exception)
      Rails.logger.warn "API Bad Request: #{exception.message}"
      render_json({ error: "bad_request", message: "Required parameters are missing or invalid" }, status: :bad_request)
    end

    def handle_invalid_filter(exception)
      render_json({ error: "validation_failed", message: exception.message, errors: [ exception.message ] }, status: :unprocessable_entity)
    end

    def handle_forbidden(exception)
      render_json({ error: "forbidden", message: exception.message }, status: :forbidden)
    end

    def handle_missing_conversion(exception)
      render_insufficient_financial_data(exception)
    end

    def render_insufficient_financial_data(exception)
      render_json({
        error: I18n.t("external_access.insufficient_data", details: exception.message),
        code: exception.is_a?(Money::ConversionError) ? "missing_conversion" : "missing_price",
        message: exception.message
      }, status: :unprocessable_entity)
    end

    def parse_date_param(key)
      Date.iso8601(params[key].to_s)
    rescue ArgumentError
      raise InvalidFilterError, "#{key} must be an ISO 8601 date"
    end

    # Log API access for monitoring and debugging
    def log_api_access
      return unless current_resource_owner

      auth_info = case @authentication_method
      when :oauth
        "OAuth Token"
      when :api_key
        "API Key: #{@api_key.name}"
      when :web_session
        "Web session"
      else
        "Unknown"
      end

      Rails.logger.info "API Request: #{request.method} #{request.path} - User: #{current_resource_owner.email} (Family: #{current_resource_owner.family_id}) - Auth: #{auth_info}"
    end

    # Family-based access control helper (to be used by subcontrollers)
    def ensure_current_family_access(resource)
      return unless resource.respond_to?(:family_id)

      unless resource.family_id == current_resource_owner.family_id
        Rails.logger.warn "API Forbidden: User #{current_resource_owner.email} attempted to access resource from family #{resource.family_id}"
        render_json({ error: "forbidden", message: "Access denied to this resource" }, status: :forbidden)
        return false
      end

      true
    end

    # Manual doorkeeper_token accessor for compatibility with manual token verification
    def doorkeeper_token
      @_doorkeeper_token
    end

    # Set up Current context for API requests since we don't use session-based auth
    def setup_current_context_for_api
      return unless @current_user

      # Build a fresh unsaved session so API requests never reuse an existing
      # web session that may already carry impersonation state.
      Current.session = @current_user.sessions.build(
        user_agent: request.user_agent,
        ip_address: request.ip
      )
      Current.session.active_impersonator_session = nil
    end
end
