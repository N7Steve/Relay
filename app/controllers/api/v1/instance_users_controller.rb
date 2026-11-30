# frozen_string_literal: true

# Instance users for super administrators in the Relay web app, like classic
# Admin::UsersController, Admin::InvitationsController, Admin::FamiliesController
# and Admin::SsoIdentityBlocksController: every family with its users and
# pending invitations, role/password/family changes, permanent removal with a
# typed confirmation, empty families and blocked SSO identities.
# Browser session only.
class Api::V1::InstanceUsersController < Api::V1::BaseController
  before_action -> { authorize_scope!(:read) }, only: %i[index deletion]
  before_action -> { authorize_scope!(:write) }, except: %i[index deletion]
  before_action :require_web_session!
  before_action :require_super_admin!
  before_action :set_user, only: %i[update deletion destroy]

  def index
    scope = User.includes(:oidc_identities, :family)
    scope = scope.where(role: params[:role]) if params[:role].present? && User.roles.key?(params[:role].to_s)
    users = scope.order(:email).to_a
    family_ids = users.map(&:family_id).uniq
    accounts = Account.where(family_id: family_ids).group(:family_id).count
    entries = Entry.joins(:account).where(accounts: { family_id: family_ids }).group("accounts.family_id").count
    invitations = Invitation.pending.where(family_id: family_ids).order(:created_at).group_by(&:family_id)
    active_super_admins = User.where(role: :super_admin, active: true).count

    families = users.group_by(&:family).sort_by { |family, _| -(entries[family.id] || 0) }.map do |family, members|
      { id: family.id, name: family.name, current: family.id == current_resource_owner.family_id,
        accounts_count: accounts[family.id] || 0, entries_count: entries[family.id] || 0,
        users: members.map { |member| user_json(member, active_super_admins) },
        invitations: (invitations[family.id] || []).map { |row| { id: row.id, email: row.email, role: row.role, expires_at: row.expires_at } } }
    end

    render_json({
      families: families,
      all_families: Family.order(:name, :created_at).map { |family| { id: family.id, name: family_label(family) } },
      unused_families: Family.left_joins(:users).where(users: { id: nil }).order(:name, :created_at).map { |family| { id: family.id, name: family_label(family) } },
      sso_identity_blocks: SsoIdentityBlock.order(created_at: :desc).map { |block| { id: block.id, label: block.identity_label, provider: block.provider, created_at: block.created_at } }
    })
  end

  def update
    values = params.require(:user).permit(:role, :family_id, :new_family_name, :new_family_moniker, :password)
    return render_validation_error(I18n.t("admin.users.update.last_super_admin_error")) if demoting_last_super_admin?(values)

    membership = membership_change?(values)
    password = values[:password].present? && @user.has_local_password?
    return render_validation_error(I18n.t("admin.users.update.password_and_family_conflict")) if membership && password

    if password
      errors = password_errors(values[:password])
      return render_validation_error(errors.join(" ")) if errors.any?
    end

    if membership
      target = nil
      ActiveRecord::Base.transaction do
        target = target_family(values)
        raise ActiveRecord::Rollback if target.nil?

        @user.transfer_to_family!(target, role: values[:role])
      end
      return render_validation_error(I18n.t("admin.users.update.family_required")) if target.nil?

      Rails.logger.info("[Api::InstanceUsers] Family changed - by_user_id=#{current_resource_owner.id} target_user_id=#{@user.id} new_family_id=#{@user.family_id}")
    else
      attributes = {}
      attributes[:role] = values[:role] if values[:role].present?
      attributes[:password] = values[:password] if password
      return render_validation_error(@user.errors.full_messages.to_sentence.presence || I18n.t("admin.users.update.failure")) unless @user.update(attributes)

      Rails.logger.info("[Api::InstanceUsers] User details changed - by_user_id=#{current_resource_owner.id} target_user_id=#{@user.id} new_role=#{@user.role}")
    end

    render_json(user_json(@user.reload, User.where(role: :super_admin, active: true).count))
  rescue ActiveRecord::RecordInvalid => error
    render_validation_error(error.record.errors.full_messages.to_sentence)
  end

  # What removing a user deletes and the text to type, like classic #deletion.
  def deletion
    return render_validation_error(I18n.t("admin.users.destroy.cannot_remove_self")) if @user.id == current_resource_owner.id

    render_json(deletion_context)
  end

  def destroy
    return render_validation_error(I18n.t("admin.users.destroy.cannot_remove_self")) if @user.id == current_resource_owner.id

    context = deletion_context
    unless ActiveSupport::SecurityUtils.secure_compare(params[:confirmation_text].to_s, context[:confirmation])
      return render_validation_error(I18n.t("admin.users.destroy.confirmation_mismatch"))
    end

    removed = @user.transaction do
      next false unless @user.permanently_remove!

      SsoAuditLog.log_user_removed!(user: @user, actor: current_resource_owner, request: request)
      true
    end
    return render_json({ removed: true }) if removed

    render_validation_error(@user.errors.full_messages.to_sentence.presence || I18n.t("admin.users.destroy.failure"))
  rescue ActiveRecord::RecordNotDestroyed => error
    DebugLogEntry.capture(category: "user_management", level: "error", message: "Permanent user removal failed while destroying an associated record",
      source: self.class.name, family: @user&.family, user: @user,
      metadata: { target_user_id: @user&.id, error_class: error.class.name, error_message: error.message, record_type: error.record&.class&.name, record_id: error.record&.id })
    render_validation_error(I18n.t("admin.users.destroy.failure"))
  end

  def destroy_invitation
    Invitation.find(params[:invitation_id]).destroy!
    render_json({ removed: true })
  end

  def destroy_family_invitations
    Family.find(params[:family_id]).invitations.pending.destroy_all
    render_json({ removed: true })
  end

  def destroy_family
    family = Family.find(params[:family_id])
    return render_validation_error(I18n.t("admin.families.destroy.family_has_users")) if family.users.exists?
    return render_validation_error(family.errors.full_messages.to_sentence) unless family.destroy

    render_json({ removed: true })
  end

  def destroy_identity_block
    block = SsoIdentityBlock.find(params[:block_id])
    SsoIdentityBlock.transaction do
      SsoAuditLog.log_identity_unblocked!(block: block, actor: current_resource_owner, request: request)
      block.destroy!
    end
    render_json({ removed: true })
  end

  private
    def require_super_admin!
      raise Api::Access::Forbidden, "Instance super administrator required" unless current_resource_owner.super_admin?
    end

    def set_user
      @user = User.find(params[:id])
    end

    def user_json(user, active_super_admins)
      last_super_admin = user.super_admin? && user.active? && active_super_admins <= 1
      { id: user.id, email: user.email, display_name: user.display_name, role: user.role, active: user.active?,
        you: user.id == current_resource_owner.id, family_id: user.family_id,
        auth: user.oidc_identities.any? ? (user.sso_only? ? "sso" : "local_and_sso") : "local",
        sso_providers: user.oidc_identities.map(&:provider).uniq,
        local_password: user.has_local_password?, last_login_at: user.last_login_at, sessions_count: user.sessions_count || 0,
        last_super_admin: last_super_admin, removable: user.id != current_resource_owner.id && !last_super_admin }
    end

    def family_label(family)
      family.name.presence || "#{family.moniker_label} (#{family.id.to_s.first(8)})"
    end

    def deletion_context
      family = @user.family
      deletes_family = family.users.count == 1
      { email: @user.email, deletes_family: deletes_family, family_name: family.name,
        accounts_count: family.accounts.count, transactions_count: family.entries.count,
        confirmation: deletes_family && family.name.present? ? family.name : @user.email }
    end

    def demoting_last_super_admin?(values)
      values[:role].present? && @user.super_admin? && values[:role] != "super_admin" && User.where(role: :super_admin).where.not(id: @user.id).none?
    end

    def membership_change?(values)
      return true if values[:new_family_name].to_s.strip.present? || values[:family_id] == "new"

      values[:family_id].present? && values[:family_id] != @user.family_id.to_s
    end

    def target_family(values)
      name = values[:new_family_name].to_s.strip
      if name.present?
        Family.create!(name: name, moniker: values[:new_family_moniker].presence || "Family")
      elsif values[:family_id].present? && values[:family_id] != "new"
        Family.find(values[:family_id])
      end
    end

    # Same criteria as classic Admin::UsersController#validate_password_criteria.
    def password_errors(password)
      errors = []
      errors << I18n.t("admin.users.update.password_too_short") if password.length < 8
      errors << I18n.t("admin.users.update.password_missing_case") unless password.match?(/[A-Z]/) && password.match?(/[a-z]/)
      errors << I18n.t("admin.users.update.password_missing_number") unless password.match?(/\d/)
      errors << I18n.t("admin.users.update.password_missing_special") unless password.match?(/[!@#$%^&*(),.?":{}|<>]/)
      errors
    end
end
