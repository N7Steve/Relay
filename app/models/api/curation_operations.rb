# frozen_string_literal: true

# Supervised curation through the shared API/MCP adapter: semantic knowledge,
# review points and the corrections made since, consolidation points and the
# deterministic verification of proposals. Everything works from Relay's own
# ledger; bank evidence and bank connections are never required.
module Api::CurationOperations
  KNOWLEDGE_FIELDS = %w[title body examples concepts topic status].freeze

  def search_knowledge(args)
    scope = readable_knowledge
    if args["account_id"]
      record = account(args["account_id"])
      scope = args.fetch("include_global", true) ? scope.where(account_id: [ record.id, nil ]) : scope.where(account_id: record.id)
    end
    scope = scope.where(status: args["status"]) if args["status"]
    scope = scope.where(topic: args["topic"]) if args["topic"]
    scope = scope.matching(args["query"].strip) if args["query"].present?
    scope = scope.recognizing(args["recognize"]) if args["recognize"]
    paginate(scope.ordered.includes(:account), args) { |entry| knowledge_json(entry) }
  end

  def get_knowledge_entry(args)
    entry = knowledge_entry(args.fetch("entry_id"))
    knowledge_json(entry).merge(overlapping: entry.overlapping.where(id: readable_knowledge.select(:id)).ordered.limit(20).map { |other| knowledge_summary(other) })
  end

  def create_knowledge_entry(args)
    scope_account = args["account_id"] && account(args["account_id"], :annotate)
    entry = user.knowledge_entries.new(args.slice(*KNOWLEDGE_FIELDS).merge(family: family, account: scope_account, last_channel: access.channel))
    # A person writing in Relay states a convention; an agent proposes a hypothesis.
    entry.status = access.channel == "web" ? "validated" : "hypothesis" unless args.key?("status")
    invalid!(entry.errors.full_messages.to_sentence) unless entry.save
    knowledge_result(entry)
  end

  def update_knowledge_entry(args)
    entry = knowledge_entry(args.fetch("entry_id"), :manage)
    if args.key?("expected_version") && args["expected_version"] != entry.lock_version
      invalid!("The knowledge entry changed since it was read (version #{entry.lock_version}); read it again before updating")
    end
    entry.assign_attributes(args.slice(*KNOWLEDGE_FIELDS).merge(last_channel: access.channel))
    entry.account = args["account_id"] && account(args["account_id"], :annotate) if args.key?("account_id")
    invalid!(entry.errors.full_messages.to_sentence) unless entry.save
    knowledge_result(entry)
  rescue ActiveRecord::StaleObjectError
    invalid!("The knowledge entry changed while updating; read it again")
  end

  def delete_knowledge_entry(args)
    entry = knowledge_entry(args.fetch("entry_id"), :manage)
    entry.destroy!
    { deleted: true, entry_id: entry.id }
  end

  def list_consolidations(args)
    record = account(args.fetch("account_id"))
    statuses = Account::Consolidation.statuses(record, viewer: user, limit: args.fetch("changes_limit", 20))
    latest_intact = statuses.reverse.find { |row| row[:status] == "intact" }
    page, limit = args.fetch("page", 1), args.fetch("per_page", 25)
    rows = statuses.reverse
    { account_id: record.id, account_name: record.name, currency: record.currency,
      consolidated_through: statuses.last && statuses.last[:status] == "intact" ? statuses.last[:consolidation].as_of.iso8601 : nil,
      last_intact_as_of: latest_intact&.dig(:consolidation)&.as_of&.iso8601,
      latest_status: statuses.last&.dig(:status),
      recalculating: record.syncing?,
      data: rows.slice((page - 1) * limit, limit).to_a.map { |row| consolidation_json(row) },
      pagination: { page: page, per_page: limit, total_count: rows.size, next_page: page * limit < rows.size ? page + 1 : nil } }
  end

  def create_consolidation(args)
    record = account(args.fetch("account_id"), :write)
    as_of = date(args.fetch("as_of"))
    invalid!("as_of cannot be in the future") if as_of > Date.current
    point = Account::Consolidation.declare!(account: record, as_of: as_of, balance: decimal(args.fetch("balance")), created_by: user,
      channel: access.channel, balance_source: args.fetch("balance_source", "manual"), notes: args["notes"])
    status = Account::Consolidation.statuses(record, viewer: user, limit: 0).find { |row| row[:consolidation].id == point.id }
    consolidation_json(status)
  rescue Account::Consolidation::BalanceMismatch => error
    invalid!(error.message)
  end

  def delete_consolidation(args)
    point = consolidation(args.fetch("consolidation_id"))
    access.require_account!(point.account, :write)
    point.destroy!
    { deleted: true, consolidation_id: point.id, ledger_changed: false }
  end

  def create_review_point(args)
    record = account(args.fetch("account_id"), :annotate)
    start_date = args["start_date"] && date(args["start_date"])
    invalid!("start_date cannot be in the future") if start_date && start_date > Date.current
    point = Account::ReviewPoint.capture!(account: record, created_by: user, channel: access.channel, start_date: start_date, notes: args["notes"],
      corrections_reviewed: args["corrections_reviewed"] == true, baseline: Current.curation_baseline)
    review_point_json(point).merge(pending_review: pending_review_json(record))
  end

  def list_review_points(args)
    record = account(args.fetch("account_id"))
    result = paginate(record.review_points.newest_first.includes(:created_by), args) { |point| point }
    result.merge(data: result[:data].map { |point| review_point_json(point, with_counts: true) })
  end

  # What changed in an account's movements since a review point (the latest
  # by default): before and after of every curated field, deletions and
  # additions. Agents compare it with knowledge to learn conventions.
  def get_curation_changes(args)
    record = account(args.fetch("account_id"))
    point = if args["review_point_id"]
      invalid!("review_point_id is not a valid id") unless UuidFormat.valid?(args["review_point_id"])
      record.review_points.find(args["review_point_id"])
    else
      record.review_points.newest_first.first
    end
    invalid!("This account has no review point yet; one is created when a sync proposal is applied") unless point
    review_point_json(point).merge(changes: point.changes(viewer: user, limit: args.fetch("limit", 100)),
      pending_review: pending_review_json(record, except: point))
  end

  def verify_proposal(args)
    change_set = proposal_for_verification(args)
    invalid!("Give operations, targets or a proposal to verify") if change_set.nil? && args["operations"].blank? && args["targets"].blank?
    report = ProposalVerification.new(access: access, operations: args.fetch("operations", []), targets: args.fetch("targets", []),
      change_set: change_set).call
    report.merge(recorded: change_set ? change_set.record_verification!(report) : false)
  end

  private
    # Only the actor's own knowledge: global entries are global for that user,
    # and account entries stay hidden once the account is no longer readable.
    def readable_knowledge
      own = KnowledgeEntry.where(user_id: user.id, family_id: family.id)
      return own.none unless access.readable?

      own.where(account_id: nil).or(own.where(account_id: access.accounts.select(:id)))
    end

    def knowledge_entry(id, permission = :read)
      raise ActiveRecord::RecordNotFound unless UuidFormat.valid?(id)
      entry = readable_knowledge.find(id)
      if permission == :manage && !knowledge_manageable?(entry)
        raise Api::Access::Forbidden, "Managing this knowledge entry requires write scope and annotate access to its account"
      end
      entry
    end

    def knowledge_manageable?(entry)
      return false unless access.writable?
      entry.user_id == user.id && (entry.account.nil? || access.allowed?(entry.account, :annotate))
    end

    def knowledge_result(entry)
      knowledge_json(entry).merge(overlapping: entry.overlapping.where(id: readable_knowledge.select(:id)).ordered.limit(20).map { |other| knowledge_summary(other) })
    end

    def knowledge_summary(entry)
      { id: entry.id, title: entry.title, status: entry.status, topic: entry.topic, account_id: entry.account_id, concepts: entry.concepts }
    end

    def knowledge_json(entry)
      knowledge_summary(entry).merge(
        body: entry.body, examples: entry.examples, account_name: entry.account&.name, scope: entry.global? ? "global" : "account",
        version: entry.lock_version, validated_at: entry.validated_at&.iso8601, last_channel: entry.last_channel,
        created_at: entry.created_at.iso8601, updated_at: entry.updated_at.iso8601,
        capabilities: { manage: knowledge_manageable?(entry) })
    end

    def consolidation(id)
      raise ActiveRecord::RecordNotFound unless UuidFormat.valid?(id)
      Account::Consolidation.where(account_id: access.accounts.select(:id)).includes(:account).find(id)
    end

    def consolidation_json(row)
      point = row.fetch(:consolidation)
      changes = row.fetch(:changes)
      { id: point.id, account_id: point.account_id, as_of: point.as_of.iso8601, balance: point.balance.to_d.to_s("F"), currency: point.currency,
        balance_source: point.balance_source, notes: point.notes, window_start: point.window_start&.iso8601, entries_count: point.entries_count,
        created_by_name: point.created_by&.display_name, channel: point.channel, created_at: point.created_at.iso8601,
        status: row.fetch(:status), current_balance: row[:current_balance]&.to_s("F"), balance_difference: row[:balance_difference]&.to_s("F"),
        affected_by: row[:affected_by] && { id: row[:affected_by].id, as_of: row[:affected_by].as_of.iso8601 },
        changes: changes, capabilities: { delete: access.allowed?(point.account, :write) } }
    end

    def review_point_json(point, with_counts: false)
      json = { id: point.id, account_id: point.account_id, window_start: point.window_start.iso8601, window_end: point.window_end.iso8601,
        entries_count: point.entries_count, notes: point.notes, created_by_name: point.created_by&.display_name, channel: point.channel,
        created_at: point.created_at.iso8601, corrections_status: point.corrections_status, superseded_at: point.superseded_at&.iso8601,
        reviewed_at: point.reviewed_at&.iso8601 }
      return json unless with_counts

      json.merge(changes: point.changes(viewer: user, limit: 0).slice(:modified_count, :deleted_count, :added_count))
    end

    # Earlier points whose corrections still await an agent's analysis, oldest
    # first: read each with get_curation_changes and its review_point_id.
    def pending_review_json(account, except: nil)
      points = account.review_points.pending_review.order(:created_at, :id).includes(:created_by)
      points = points.where.not(id: except.id) if except
      points.map { |point| review_point_json(point, with_counts: true) }
    end

    def proposal_for_verification(args)
      if args["change_set_id"]
        invalid!("change_set_id is not a valid id") unless UuidFormat.valid?(args["change_set_id"])
        set = Mcp::ChangeSet.for_actor(user).find(args["change_set_id"])
        invalid!("Only open or failed proposals can be verified") unless set.status.in?(%w[pending failed])
        return set
      end
      return unless args["open_proposal"]

      authority = access.delegated_authority
      set = Mcp::ChangeSet.for_actor(user).where(status: "pending").order(created_at: :desc)
        .detect { |candidate| Mcp::ChangeSet.same_connection?(candidate.authority, authority) }
      set || invalid!("This connection has no open proposal")
    end
end
