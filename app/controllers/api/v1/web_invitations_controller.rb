# frozen_string_literal: true

# Landing of an invitation link (/invitations/:token/accept) in the Relay web
# app, like classic InvitationsController#accept: anyone with a pending link
# sees who invites them and where, then creates an account
# (POST /api/v1/web_registration with the token) or signs in
# (POST /api/v1/web_session with the token). A person already signed in on the
# web app joins with POST .../accept, under the same Invitation#accept_for
# rules as a sign-in: matching email and no accounts left behind elsewhere.
class Api::V1::WebInvitationsController < Api::V1::BaseController
  include Api::V1::WebSessionSupport

  skip_before_action :authenticate_request!, only: :show
  skip_before_action :check_api_key_rate_limit, only: :show
  skip_before_action :log_api_access, only: :show
  before_action -> { authorize_scope!(:write) }, only: :accept
  before_action :require_web_session!, only: :accept
  before_action :set_invitation

  def show
    render_json({
      email: @invitation.email,
      role: @invitation.role,
      family_name: @invitation.family.name,
      moniker: @invitation.family.moniker,
      inviter_name: @invitation.inviter.display_name,
      expires_at: @invitation.expires_at,
      signup_open: Setting.onboarding_state != "closed"
    })
  end

  def accept
    if @web_session.active_impersonator_session.present?
      raise Api::Access::Forbidden, "Invitations cannot be accepted while impersonating"
    end

    user = current_resource_owner
    unless @invitation.email.to_s.casecmp?(user.email.to_s.strip)
      return render_json({ error: "invitation_email_mismatch", message: "This invitation was sent to another email address" }, status: :unprocessable_entity)
    end
    if @invitation.would_orphan_owned_accounts?(user)
      return render_json({ error: "owns_other_family_data", message: I18n.t("invitations.create.existing_user_has_family_data") }, status: :unprocessable_entity)
    end

    if @invitation.accept_for(user)
      render_json(authenticated_payload(@web_session.reload).merge(joined_family: true))
    else
      render_validation_error("The invitation could not be accepted")
    end
  end

  private
    # Only pending links: accepted or expired ones are not found, as in classic.
    def set_invitation
      @invitation = Invitation.pending.find_by(token: params[:token].to_s)
      raise ActiveRecord::RecordNotFound unless @invitation
    end
end
