# frozen_string_literal: true

# Review of the changes an MCP agent proposed (classic
# Settings::PendingChangesController). Approving or rejecting needs a person:
# only the Relay web session may call it, never the agent's own credential.
class Api::V1::PendingChangesController < Api::V1::BaseController
  before_action -> { authorize_scope!(:read) }, only: %i[index show]
  before_action -> { authorize_scope!(:write) }, only: %i[approve reject]
  before_action :require_web_session!
  before_action :set_change_set, only: %i[show approve reject]

  def index
    change_sets = Mcp::ChangeSet.for_actor(current_resource_owner).order(created_at: :desc).limit(50).to_a
    summary = Mcp::ChangeSet::Summary.new(change_sets: change_sets, actor: current_resource_owner)

    render json: { data: change_sets.map { |change_set| change_set_json(change_set, summary) } }
  end

  # One proposal with everything the review page needs: each operation with
  # its current and proposed values (as of now) and the failure, if any.
  def show
    summary = Mcp::ChangeSet::Summary.new(change_sets: [ @change_set ], actor: current_resource_owner)
    render json: change_set_json(@change_set, summary, full: true)
  end

  def approve
    @change_set.approve!(actor: current_resource_owner, token: params[:review_token])
    render_change_set
  end

  def reject
    @change_set.reject!(actor: current_resource_owner, token: params[:review_token])
    render_change_set
  end

  private

    def set_change_set
      @change_set = Mcp::ChangeSet.for_actor(current_resource_owner).find_by(id: params[:id])
      render json: { error: "not_found", message: "Proposal not found" }, status: :not_found unless @change_set
    end

    def render_change_set
      summary = Mcp::ChangeSet::Summary.new(change_sets: [ @change_set.reload ], actor: current_resource_owner)
      render json: change_set_json(@change_set, summary)
    end

    def change_set_json(change_set, summary, full: false)
      reviewable = change_set.status.in?(%w[pending failed])
      json = {
        id: change_set.id,
        status: change_set.status,
        created_at: change_set.created_at.iso8601,
        credential_name: change_set.credential_name,
        operations_count: change_set.operations.size,
        applied_count: change_set.operations.count { |operation| operation["status"] == "applied" },
        connection_unavailable: change_set.status == "pending" && change_set.connection_unavailable?,
        review_token: reviewable ? change_set.review_token : nil,
        groups: summary.groups(change_set).map { |group| group_json(group, full: full) }
      }
      return json unless full

      json.merge(failure_message: change_set.overview.dig(:failure, "error_message"), verification: verification_json(change_set))
    end

    # The agent's balance verification, as recorded, and whether it still
    # holds: the operations it covered and the ledger it started from.
    def verification_json(change_set)
      return nil if change_set.verification.blank?

      report = change_set.verification.fetch("report", {})
      readable = Api::Access.new(user: current_resource_owner, scopes: %w[read]).accounts.pluck(:id).to_set
      changed = change_set.status == "pending" ? change_set.changed_since_verification : []
      {
        verified_at: report["verified_at"],
        current: change_set.verification_current?,
        ledger_changed: changed.any?,
        complete: report["complete"],
        balanced: report["balanced"],
        accounts: Array(report["accounts"]).select { |row| readable.include?(row["account_id"]) }
          .map { |row| row.slice("account_id", "name", "currency", "date", "balance_before", "balance_after", "net_change", "target_balance", "difference", "balanced", "error", "strategy_note") },
        warnings: Array(report["warnings"]).select { |row| readable.include?(row["account_id"]) }.map { |row| row.slice("account_name", "as_of", "message") },
        failed_operations: Array(report["operations"]).select { |row| row["status"].in?(%w[failed not_simulable]) }.map { |row| row.slice("name", "status", "error", "reason") }
      }
    end

    def group_json(group, full: false)
      {
        type: group[:type],
        action: group[:action],
        currency: group[:currency],
        accounts: group[:accounts],
        names: group[:names],
        count: group[:count],
        amount: group[:amount]&.to_s,
        states: group[:states],
        details: group[:details].map do |detail|
          detail.slice(:name, :operation, :state, :changes, :error, *(full ? [ :context ] : []))
        end
      }
    end
end
