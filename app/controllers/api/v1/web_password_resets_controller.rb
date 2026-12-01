# frozen_string_literal: true

# Password reset for the Relay web app, with classic PasswordResetsController's
# rules: only while password features are enabled, never for SSO-only users,
# and the request never reveals whether an email has an account. A request made
# from the web app gets an email link that opens the web app; the classic link
# (/password_reset/edit) keeps working for requests made in classic Relay.
class Api::V1::WebPasswordResetsController < Api::V1::BaseController
  include Api::V1::WebSessionSupport

  skip_before_action :authenticate_request!
  skip_before_action :check_api_key_rate_limit
  skip_before_action :log_api_access
  before_action :require_verified_request, only: %i[create update]
  before_action :ensure_password_resets_enabled, only: %i[create update]

  def show
    payload = { enabled: AuthConfig.password_features_enabled? }
    payload[:token_valid] = token_user.present? if params[:token].present?
    render_json(payload)
  end

  def create
    user = User.find_by(email: params[:email].to_s)
    if user && !user.sso_only?
      mail_params = { user: user, token: user.generate_token_for(:password_reset) }
      mail_params[:web_port] = web_app_port if web_app_request?
      PasswordMailer.with(**mail_params).password_reset.deliver_later
    end

    # Same answer whether or not the email exists (no account enumeration).
    render_json({ requested: true, message: I18n.t("password_resets.new.requested") }, status: :accepted)
  end

  def update
    user = token_user
    unless user
      return render_json({ error: "invalid_token", message: I18n.t("password_resets.update.invalid_token") }, status: :unprocessable_entity)
    end
    if user.sso_only?
      return render_json({ error: "sso_only_user", message: I18n.t("password_resets.sso_only_user") }, status: :forbidden)
    end

    # User declares has_secure_password without validations, so the new
    # password must be typed twice here (as in AccountSecurityController).
    # (A blank one would be ignored by has_secure_password and still answer success.)
    password = params[:password].to_s
    user.errors.add(:password, :blank) if password.blank?
    user.errors.add(:password_confirmation, :confirmation, attribute: User.human_attribute_name(:password)) if password != params[:password_confirmation].to_s
    return render_validation_error(user.errors.full_messages.to_sentence) if user.errors.any?

    if user.update(password: password)
      render_json({ updated: true, message: I18n.t("password_resets.update.success") })
    else
      render_validation_error(user.errors.full_messages.to_sentence)
    end
  end

  private
    # Expires after 15 minutes and as soon as the password changes.
    def token_user
      @token_user ||= User.find_by_token_for(:password_reset, params[:token].to_s)
    end

    def ensure_password_resets_enabled
      return if AuthConfig.password_features_enabled?

      render_json({ error: "password_resets_disabled", message: I18n.t("password_resets.disabled") }, status: :forbidden)
    end
end
