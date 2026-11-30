# frozen_string_literal: true

# How the signed-in person enters Relay, for the Relay web app: password,
# two-step verification (TOTP + backup codes), passkeys and linked SSO
# identities. Same flows and checks as classic PasswordsController,
# MfaController, Settings::SecuritiesController, Settings::SsoIdentitiesController
# and Settings::WebauthnCredentialsController. Browser session only: API keys and
# OAuth tokens never manage sign-in credentials.
class Api::V1::AccountSecurityController < Api::V1::BaseController
  before_action -> { authorize_scope!(:read) }, only: :show
  before_action -> { authorize_scope!(:write) }, except: :show
  before_action :require_web_session!

  MFA_ALREADY_ENABLED = "Two-step verification is already enabled"

  def show
    render_json(security_payload)
  end

  # Same form as classic PasswordsController#update. User declares
  # has_secure_password without validations, which also skips the challenge and
  # confirmation checks, so they are enforced here: the current password must
  # be right (when the user has one) and the new one typed twice.
  def update_password
    attributes = params.require(:user).permit(:password, :password_confirmation, :password_challenge)
    user.errors.add(:password, :blank) if attributes[:password].blank?
    user.errors.add(:password_confirmation, :confirmation, attribute: User.human_attribute_name(:password)) if attributes[:password] != attributes[:password_confirmation]
    user.errors.add(:password_challenge, :invalid) if user.password_digest.present? && !user.authenticate(attributes[:password_challenge].to_s)
    return render_validation_error(user.errors.full_messages.to_sentence) if user.errors.any?

    if user.update(password: attributes[:password])
      render_json({ updated: true })
    else
      render_validation_error(user.errors.full_messages.to_sentence)
    end
  end

  # Starts (or resumes) enrollment, like classic MfaController#new. The secret
  # is shown once so it can be typed into an authenticator app.
  def setup_mfa
    return render_validation_error(MFA_ALREADY_ENABLED) if user.otp_required?

    user.setup_mfa! unless user.otp_secret.present?
    render_json({ secret: user.otp_secret, provisioning_uri: user.provisioning_uri, qr_svg: qr_svg(user.provisioning_uri) })
  end

  # Confirms enrollment with a code, like classic MfaController#create: a wrong
  # code discards the pending secret; a replayed one keeps it.
  def enable_mfa
    return render_validation_error(MFA_ALREADY_ENABLED) if user.otp_required?

    case user.verify_otp(params[:code].to_s)
    when :accepted
      render_json({ enabled: true, backup_codes: user.enable_mfa! })
    when :replayed
      render_json({ error: "code_already_used", message: I18n.t("mfa.create.code_already_used"), restart: false }, status: :unprocessable_entity)
    else
      user.disable_mfa!
      render_json({ error: "invalid_code", message: I18n.t("mfa.create.invalid_code"), restart: true }, status: :unprocessable_entity)
    end
  end

  # Also removes passkeys, which need two-step verification (User#disable_mfa!).
  def disable_mfa
    user.disable_mfa!
    render_json(security_payload)
  end

  def destroy_passkey
    user.webauthn_credentials.find(params[:passkey_id]).destroy!
    render_json(security_payload)
  end

  def destroy_sso_identity
    identity = user.oidc_identities.find(params[:identity_id])
    return render_validation_error(I18n.t("settings.sso_identities.destroy.cannot_unlink_last")) unless sso_unlinkable?

    provider = identity.provider
    identity.destroy!
    SsoAuditLog.log_unlink!(user: user, provider: provider, request: request)
    render_json(security_payload)
  end

  private
    def user
      current_resource_owner
    end

    def sso_unlinkable?
      user.oidc_identities.count > 1 || user.password_digest.present?
    end

    def security_payload
      identities = user.oidc_identities.order(:provider).to_a
      {
        has_password: user.password_digest.present?,
        mfa_enabled: user.otp_required?,
        encryption_unconfigured: !ActiveRecordEncryptionConfig.explicitly_configured?,
        sso_available: identities.any? || AuthConfig.sso_providers.any?,
        sso_unlinkable: sso_unlinkable?,
        passkeys: user.webauthn_credentials.order(created_at: :asc).map do |credential|
          { id: credential.id, nickname: credential.nickname, created_at: credential.created_at, last_used_at: credential.last_used_at }
        end,
        sso_identities: identities.map do |identity|
          config = identity.provider_config
          { id: identity.id, provider: identity.provider, label: config&.dig(:label) || identity.provider.titleize,
            email: identity.info&.dig("email"), last_authenticated_at: identity.last_authenticated_at }
        end
      }
    end

    # Same QR as classic MfaHelper#generate_mfa_qr_code, as a standalone SVG
    # document the web app shows through <img> on a light tile in either theme.
    # One unit per module and only a viewBox: classic's extra width/height
    # attributes duplicate rqrcode's, which an inline HTML parser tolerates but
    # an image (XML) does not.
    def qr_svg(uri)
      RQRCode::QRCode.new(uri).as_svg(color: "141414", module_size: 1, standalone: true, use_path: true, viewbox: true)
    end
end
