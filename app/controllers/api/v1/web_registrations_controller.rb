# frozen_string_literal: true

# Sign-up for the Relay web app, with classic RegistrationsController's policy:
# closed instances refuse it, invite-only instances need an invite code (or
# join their default family), and an invitation link joins its family with its
# role and email. The new account is signed in with the shared session cookie.
class Api::V1::WebRegistrationsController < Api::V1::BaseController
  include Api::V1::WebSessionSupport

  skip_before_action :authenticate_request!
  skip_before_action :check_api_key_rate_limit
  skip_before_action :log_api_access
  before_action :require_verified_request, only: :create
  before_action :set_invitation

  # Same checks as RegistrationsController#validate_password_requirements.
  PASSWORD_RULES = [
    [ ->(password) { password.length >= 8 }, "must be at least 8 characters" ],
    [ ->(password) { password.match?(/[A-Z]/) && password.match?(/[a-z]/) }, "must include both uppercase and lowercase letters" ],
    [ ->(password) { password.match?(/\d/) }, "must include at least one number" ],
    [ ->(password) { password.match?(/[!@#$%^&*(),.?":{}|<>]/) }, "must include at least one special character" ]
  ].freeze

  def show
    render_json({
      signup_open: signup_open?,
      invite_code_required: invite_code_required?,
      first_user: self_hosted_first_login?,
      invitation: invitation_payload
    })
  end

  def create
    return render_signup_closed unless signup_open?

    @user = User.new(registration_params.except(:invite_code, :invitation))
    return if password_requirements_failed?

    assign_family
    if signup_with_invite_claim!
      start_web_session(@session, @user, status: :created)
    elsif @invite_code_invalid
      render_json({ error: "invalid_invite_code", message: I18n.t("registrations.create.invalid_invite_code") }, status: :unprocessable_entity)
    else
      errors = @user.errors.full_messages.presence || [ I18n.t("registrations.create.failure") ]
      render_json({ error: "validation_failed", message: errors.to_sentence, errors: errors }, status: :unprocessable_entity)
    end
  end

  private
    def registration_params
      fields = %i[email password first_name last_name invite_code invitation]
      params.slice(*fields).permit(*fields)
    end

    def set_invitation
      token = params[:invitation].to_s
      @invitation = Invitation.pending.find_by(token: token) if token.present?
    end

    def signup_open?
      Setting.onboarding_state != "closed"
    end

    def render_signup_closed
      render_json({ error: "signup_closed", message: I18n.t("registrations.closed") }, status: :forbidden)
    end

    def invitation_payload
      return unless @invitation

      {
        email: @invitation.email,
        role: @invitation.role,
        family_name: @invitation.family.name,
        inviter_name: @invitation.inviter.display_name,
        expires_at: @invitation.expires_at
      }
    end

    def password_requirements_failed?
      password = registration_params[:password].to_s
      # Blank passwords fall through to the model's own validation, as in classic.
      return false if password.blank?

      PASSWORD_RULES.each { |check, message| @user.errors.add(:password, message) unless check.call(password) }
      return false if @user.errors.empty?

      errors = @user.errors.full_messages
      render_json({ error: "validation_failed", message: errors.to_sentence, errors: errors }, status: :unprocessable_entity)
      true
    end

    # Same family placement as RegistrationsController#create.
    def assign_family
      if @invitation
        @user.family = @invitation.family
        @user.role = @invitation.role
        @user.email = @invitation.email
      elsif (default_family_id = Setting.invite_only_default_family_id).present? &&
            Setting.onboarding_state == "invite_only" &&
            (default_family = Family.find_by(id: default_family_id))
        @user.family = default_family
        @user.role = :member
      else
        @user.family = Family.new
        @creating_new_family = true
      end
    end

    # Save, invite-code claim, invitation acceptance and session are atomic,
    # so a failed signup never burns a valid invite code (as in classic).
    def signup_with_invite_claim!
      invite_code = registration_params[:invite_code]
      @invite_code_invalid = invite_code_required? && invite_code.blank?
      return false if @invite_code_invalid

      success = false
      ActiveRecord::Base.transaction do
        if @creating_new_family
          User.lock_first_user_role!
          @user.role = User.role_for_new_family_creator
        end

        raise ActiveRecord::Rollback unless @user.save

        if invite_code_required? && !InviteCode.claim!(invite_code)
          @invite_code_invalid = true
          raise ActiveRecord::Rollback
        end

        @invitation&.update!(accepted_at: Time.current)
        @user.family.auto_share_existing_accounts_with(@user)
        @session = create_session_for(@user)
        raise ActiveRecord::Rollback unless @session

        success = true
      end
      success
    end
end
