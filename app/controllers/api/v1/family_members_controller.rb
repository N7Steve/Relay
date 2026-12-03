# frozen_string_literal: true

# Removing a member from the family in the Relay web app, with the rules of
# classic Settings::ProfilesController#destroy: family administrators only,
# never themselves, never someone who still owns accounts in another family;
# the member's invitation to this family goes too. A household member stays as
# a deactivated record, so its history is kept. Browser session only: API
# keys and OAuth tokens never remove people.
class Api::V1::FamilyMembersController < Api::V1::BaseController
  before_action -> { authorize_scope!(:write) }
  before_action :require_web_session!

  def destroy
    actor = current_resource_owner
    family = actor.family
    raise Api::Access::Forbidden, I18n.t("settings.profiles.destroy.not_authorized") unless actor.admin?

    member = family.users.find(params[:id])
    return render_validation_error(I18n.t("settings.profiles.destroy.cannot_remove_self")) if member == actor
    if member.owned_accounts.where.not(family_id: family.id).exists?
      return render_validation_error(I18n.t("settings.profiles.destroy.member_owns_other_family_data"))
    end

    email = member.email
    if member.remove_from_family
      family.invitations.find_by(email: email)&.destroy
      render_json({ removed: true, id: member.id, message: I18n.t("settings.profiles.destroy.member_removed") })
    else
      render_validation_error(member.errors.full_messages.to_sentence.presence || I18n.t("settings.profiles.destroy.member_removal_failed"))
    end
  end
end
