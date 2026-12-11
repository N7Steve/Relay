# frozen_string_literal: true

# Shared authorization vocabulary for API clients and the future MCP adapter.
# Token scopes restrict the actor; they never grant access to another account.
class Api::Access
  Forbidden = Class.new(StandardError)
  # The signed-in Relay web app acts with the user's full web permissions.
  WEB_SESSION_SCOPES = %w[read_write].freeze

  attr_reader :user, :scopes

  def initialize(user:, scopes:, credential: nil, approved_change_set_id: nil)
    @user = user
    @scopes = scopes.map(&:to_s)
    @credential = credential
    @approved_change_set_id = approved_change_set_id
  end

  def delegated_authority
    authority = { "user_id" => user.id, "family_id" => user.family_id,
      "credential_type" => @credential&.class&.name, "credential_id" => @credential&.id }
    authority["approved_change_set_id"] = @approved_change_set_id if @approved_change_set_id
    authority["authentik"] = @credential.claims if @credential.is_a?(Mcp::AuthentikCredential)
    authority
  end

  def credential_label
    return @credential.name if @credential.is_a?(ApiKey)
    return "Relay web" if @credential.is_a?(Session)

    @credential&.application&.name || "MCP"
  end

  # Where a write comes from, recorded as provenance (bank evidence batches).
  def channel
    return "mcp" if @approved_change_set_id
    @credential.is_a?(Session) ? "web" : "api"
  end

  # The credential's name, or for an approved MCP proposal the connection that staged it.
  def provenance_label
    return Mcp::ChangeSet.find_by(id: @approved_change_set_id)&.credential_name || "MCP" if @approved_change_set_id

    credential_label
  end

  def self.from_delegation!(authority, family:)
    actor = User.find_by(id: authority.fetch("user_id"), family_id: family.id)
    raise Forbidden, "Delegated actor is unavailable" unless actor && actor.family_id == authority["family_id"]
    if authority["approved_change_set_id"]
      change_set = Mcp::ChangeSet.for_actor(actor).find_by(id: authority["approved_change_set_id"])
      return for_mcp_approval!(change_set, actor: actor)
    end

    credential = case authority["credential_type"]
    when "Mcp::AuthentikCredential"
      begin
        Mcp::AuthentikCredential.from_delegation!(authority, actor: actor)
      rescue Mcp::Authentik::Invalid
        nil
      end
    when "ApiKey" then actor.api_keys.active.find_by(id: authority["credential_id"])
    when "Session"
      session = Session.find_by(id: authority["credential_id"])
      # Same resolution as Current.user: an impersonation acts as its target.
      session if session && (session.active_impersonator_session&.impersonated || session.user) == actor
    when "Doorkeeper::AccessToken"
      token = Doorkeeper::AccessToken.find_by(id: authority["credential_id"], resource_owner_id: actor.id)
      token if token&.accessible? && (token.mcp_resource.blank? || (Mcp::Configuration.enabled? && token.mcp_resource == Mcp::Configuration.resource && Mcp::Configuration.client_allowed?(token.application&.uid)))
    end
    raise Forbidden, "Delegated credential was revoked or expired" unless credential
    scopes = credential.is_a?(Session) ? WEB_SESSION_SCOPES : credential.scopes.to_a
    access = new(user: actor, scopes: scopes, credential: credential)
    raise Forbidden, "Delegated authority changed: write scope or actor activity" unless access.writable?
    access
  end

  # Web approval authorizes this proposal and the jobs launched by its
  # operations. The originating MCP connection only authorized staging.
  def self.for_mcp_approval!(change_set, actor:)
    unless actor.active? && change_set&.approved_at? && change_set.user_id == actor.id && change_set.family_id == actor.family_id
      raise Forbidden, "Proposal approval or actor is unavailable"
    end
    raise Forbidden, "MCP is no longer enabled" unless Mcp::Configuration.enabled?

    new(user: actor, scopes: %w[read_write], approved_change_set_id: change_set.id)
  end

  def readable?
    user.active? && (scopes & %w[read read_write]).any?
  end

  def writable?
    readable? && scopes.include?("read_write")
  end

  # Includes the accounts a family manager reaches through the Family section,
  # so MCP can operate on them as the web does. Reports still merge
  # Account.included_in_finances_for, which leaves those accounts out.
  def accounts
    readable? ? user.family.accounts.reachable_by(user) : user.family.accounts.none
  end

  def family_managed?(account)
    family_managed_ids.include?(account.id)
  end

  def allowed?(account, action)
    return false unless readable? && account.family_id == user.family_id

    permission = account.owner_id == user.id ? :owner : share_permissions[account.id]&.to_sym
    permission ||= :full_control if family_managed?(account)
    case action.to_sym
    when :read then permission.present?
    when :annotate then writable? && (permission == :owner || permission.to_s.in?(AccountShare::ANNOTATE_PERMISSIONS))
    when :write then writable? && permission.in?([ :owner, :full_control ])
    else false
    end
  end

  def require_account!(account, action)
    raise Forbidden, "Account permission does not allow this operation" unless allowed?(account, action)
  end

  # Family-wide imports, connections and syncs cannot be scoped to just one
  # shared account. The existing settings UI reserves provider management to admins.
  def family_admin?
    readable? && user.admin?
  end

  def complete_account_visibility?
    readable? && !user.family.accounts.where.not(id: accounts.select(:id)).exists?
  end

  def account_capabilities(account)
    { read: allowed?(account, :read), annotate: allowed?(account, :annotate), write: allowed?(account, :write) }
  end

  private
    def share_permissions
      @share_permissions ||= user.account_shares.pluck(:account_id, :permission).to_h
    end

    def family_managed_ids
      @family_managed_ids ||= user.family_managed_accounts.ids.to_set
    end
end
