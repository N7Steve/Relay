# frozen_string_literal: true

# Sign-in for the Relay web app (web/). It shares the signed session cookie of
# the classic interface, so signing in or out on either one applies to both.
# Every write needs the CSRF token this endpoint returns.
class Api::V1::WebSessionsController < Api::V1::BaseController
  skip_before_action :authenticate_request!, only: %i[show create verify_mfa]
  skip_before_action :check_api_key_rate_limit, only: %i[show create verify_mfa]
  skip_before_action :log_api_access, only: %i[show create verify_mfa]
  before_action :require_verified_request, only: %i[create verify_mfa]
  before_action :require_web_session, only: :destroy

  def show
    if (session_record = find_session_by_cookie)
      Current.session = session_record
      end_impersonation_if_target_inactive!
      render_json(authenticated_payload(session_record))
    else
      render_json(anonymous_payload.merge(mfa_required: session[:mfa_user_id].present?))
    end
  end

  def create
    session.delete(:mobile_sso)
    user = authenticate_credentials
    return if performed?

    unless user
      return render_json({ error: "invalid_credentials", message: I18n.t("sessions.create.invalid_credentials") }, status: :unauthorized)
    end
    return render_deactivated unless user.active?

    if user.otp_required?
      session[:mfa_user_id] = user.id
      render_json(anonymous_payload.merge(mfa_required: true))
    else
      sign_in(user)
    end
  end

  def verify_mfa
    user = User.find_by(id: session[:mfa_user_id])
    return render_json({ error: "mfa_not_started", message: I18n.t("sessions.create.invalid_credentials") }, status: :unprocessable_entity) unless user

    # Checked before verify_otp? so a deactivated user cannot burn a backup code.
    unless user.active?
      session.delete(:mfa_user_id)
      return render_deactivated
    end

    if user.verify_otp?(params[:code].to_s)
      session.delete(:mfa_user_id)
      sign_in(user)
    else
      render_json({ error: "invalid_code", message: I18n.t("mfa.verify_code.invalid_code") }, status: :unauthorized)
    end
  end

  def destroy
    user = @web_session.user
    @web_session.destroy!
    cookies.delete(:session_token)
    SsoAuditLog.log_logout!(user: user, request: request)
    render_json(anonymous_payload.merge(mfa_required: false))
  end

  private
    # Same local-login policy as SessionsController#create.
    def authenticate_credentials
      email = params[:email].to_s
      password = params[:password].to_s

      unless AuthConfig.local_login_enabled?
        candidate = User.find_by(email: email) if AuthConfig.local_admin_override_enabled?
        unless candidate&.super_admin?
          render_json({ error: "local_login_disabled", message: I18n.t("sessions.create.local_login_disabled") }, status: :forbidden)
          return
        end
      end

      User.authenticate_by(email: email, password: password)
    end

    def sign_in(user)
      session_record = create_session_for(user)
      return render_deactivated unless session_record

      Current.session = session_record
      accept_pending_invitation_for(user)
      render_json(authenticated_payload(session_record))
    end

    def require_verified_request
      return if verified_request?

      render_json({ error: "invalid_csrf_token", message: "The request is missing a valid CSRF token" }, status: :forbidden)
    end

    def require_web_session
      return if @authentication_method == :web_session

      render_json({ error: "forbidden", message: "Only the Relay web session can sign out here" }, status: :forbidden)
    end

    def render_deactivated
      render_json({ error: "account_deactivated", message: I18n.t("sessions.create.account_deactivated") }, status: :forbidden)
    end

    def anonymous_payload
      { authenticated: false, csrf_token: form_authenticity_token }
    end

    def authenticated_payload(session_record)
      user = web_session_user(session_record)
      family = user.family
      {
        authenticated: true,
        csrf_token: form_authenticity_token,
        user: {
          id: user.id,
          email: user.email,
          first_name: user.first_name,
          last_name: user.last_name,
          display_name: user.display_name,
          initials: user.initials,
          avatar_url: avatar_url(user),
          role: user.role,
          admin: user.admin?,
          theme: user.theme,
          locale: user.locale,
          preview_features: user.preview_features_enabled?,
          family_manager: user.family_manager?,
          show_family_accounts: user.show_family_accounts?,
          impersonated: session_record.active_impersonator_session.present?
        },
        family: {
          id: family.id,
          name: family.name,
          currency: family.currency,
          locale: family.locale,
          country: family.country,
          timezone: family.timezone,
          date_format: family.date_format
        }
      }
    end

    # The profile picture shown by the Relay web chrome, through the API's
    # avatar endpoint; the version changes with every upload so a replaced
    # picture is never served from the browser cache.
    def avatar_url(user)
      image = user.profile_image
      return unless image.attached? && image.content_type.in?(Api::V1::LogosController::CONTENT_TYPES)

      api_v1_user_avatar_path(user, v: image.blob.created_at.to_i)
    end
end
