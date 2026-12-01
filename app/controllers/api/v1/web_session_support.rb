# frozen_string_literal: true

# Shared by the Relay web app's browser flows (sign-in, sign-up, password
# reset, invitations): the CSRF check for requests made before a session
# exists, and the session payload the web app reads once someone signs in.
module Api::V1::WebSessionSupport
  extend ActiveSupport::Concern

  private
    # The web app reads the token from GET /api/v1/web_session first. Rails'
    # forgery protection also checks the origin.
    def require_verified_request
      return if verified_request?

      render_json({ error: "invalid_csrf_token", message: "The request is missing a valid CSRF token" }, status: :forbidden)
    end

    # Starts the shared session (same cookie as classic Relay) and joins the
    # invitation the sign-in form stored, as classic SessionsController does.
    def sign_in(user, status: :ok)
      session_record = create_session_for(user)
      return render_deactivated unless session_record

      start_web_session(session_record, user, status: status)
    end

    def start_web_session(session_record, user, status: :ok)
      Current.session = session_record
      joined = accept_pending_invitation_for(user)
      render_json(authenticated_payload(session_record).merge(joined_family: joined), status: status)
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

    # Email links built for a request made from the Relay web app land in the
    # web app: same configured mailer host, on the web app's port. The Host
    # header is never trusted for these links (password reset poisoning).
    def web_app_request?
      request.port == web_app_port
    end

    def web_app_port
      Integer(ENV.fetch("RELAY_WEB_PORT", WebFrontend::DEFAULT_PORT))
    rescue ArgumentError, TypeError
      WebFrontend::DEFAULT_PORT
    end
end
