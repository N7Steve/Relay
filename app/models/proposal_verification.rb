# Deterministic verification of a proposal before it is applied. The
# operations run through the same shared domain adapter and permission checks
# as an approved proposal, inside a transaction that is always rolled back;
# the native engine then recalculates the affected accounts. Nothing persists
# and no job is enqueued (application jobs enqueue after commit).
#
# Every figure is BigDecimal from Relay's own ledger: the starting balance, the
# balance after the operations, their net impact and, when a target is given,
# the exact difference. It never proposes adjustments to close a gap.
class ProposalVerification
  MAX_OPERATIONS = Mcp::ChangeSet::MAX_OPERATIONS
  MAX_TARGETS = 50
  # Operations whose effects reach beyond the database (files, imports, bank
  # or Drive connections, credentials) cannot be rehearsed.
  EXTERNAL = /sync|import|upload|attach|statement|backup|restore|bank|drive|document|file|export|invit|password|mfa|webauthn|api_key|oauth|session|insight/
  # Curation bookkeeping has no ledger effect and is not rehearsed.
  LEDGER_NEUTRAL = /knowledge|review_point|consolidation|verify_proposal/

  attr_reader :access, :change_set

  def initialize(access:, operations: [], targets: [], change_set: nil)
    @access = access
    @change_set = change_set
    @explicit = operations
    @targets = targets
  end

  def call
    raise Api::Access::Forbidden, "Verification rehearses writes and needs write scope" unless access.writable?
    rows = planned_operations
    raise Api::Input::Invalid, "A verification takes at most #{MAX_OPERATIONS} operations" if rows.size > MAX_OPERATIONS
    raise Api::Input::Invalid, "A verification takes at most #{MAX_TARGETS} targets" if @targets.size > MAX_TARGETS
    targets = @targets.to_h do |target|
      account = account!(target.fetch("account_id"))
      date = target["date"] ? Api::Input.date(target["date"], name: "date") : Date.current
      [ account.id, { balance: Api::Input.decimal(target.fetch("balance"), name: "balance"), date: date } ]
    end

    candidate_ids = access.accounts.pluck(:id)
    before_state = Account::LedgerState.tokens(candidate_ids)
    dates = targets.transform_values { |target| target[:date] }
    cutoffs = Account::Consolidation.where(account_id: candidate_ids).group(:account_id).maximum(:as_of)
    consolidated_before = consolidation_tokens(cutoffs)
    outcomes, after_readings, after_state, consolidated_after = rehearse(rows, candidate_ids, before_state, targets.keys, dates, cutoffs)
    affected = (after_state.keys.select { |id| after_state[id] != before_state[id] } + targets.keys).uniq
    readings_before = Account::BalanceProbe.read(affected, dates: dates)

    accounts = Account.where(id: affected).index_by(&:id)
    report_accounts = affected.map do |id|
      account_report(accounts.fetch(id), readings_before[id], after_readings[id], targets[id], before_state[id])
    end
    complete = outcomes.none? { |row| row[:status].in?(%w[failed not_simulable]) }
    with_targets = report_accounts.select { |row| row[:target_balance] }
    {
      verified_at: Time.current.iso8601,
      change_set_id: change_set&.id,
      complete: complete,
      balanced: with_targets.empty? || !complete ? nil : with_targets.all? { |row| row[:balanced] },
      operations: outcomes,
      accounts: report_accounts,
      warnings: consolidation_warnings(cutoffs, consolidated_before, consolidated_after, accounts),
      note: "Figures come from Relay's native recalculation of its own ledger. Targets are available balances: movements recorded " \
        "for pending holds already count. A difference is reported, never adjusted."
    }
  end

  # The digest of the operations a stored verification covered.
  def self.operations_digest(operations)
    Digest::SHA256.hexdigest(JSON.generate(operations.map { |row| row.slice("id", "name", "arguments") }))
  end

  private
    def planned_operations
      staged = change_set ? change_set.operations.reject { |row| row["status"] == "applied" } : []
      staged + @explicit.each_with_index.map do |row, index|
        { "id" => "explicit-#{index}", "name" => row.fetch("name"), "arguments" => row.fetch("arguments", {}) }
      end
    end

    # Runs the operations and measures the accounts they changed, then rolls
    # everything back. Each operation has its own savepoint: a failure stops
    # the rehearsal exactly as it would stop an approved proposal.
    def rehearse(rows, candidate_ids, before_state, target_ids, dates, cutoffs)
      outcomes = []
      results = {}
      readings = {}
      state = {}
      consolidated = {}
      ActiveRecord::Base.transaction(requires_new: true) do
        stopped = false
        rows.each_with_index do |row, index|
          name = row.fetch("name")
          outcome = { index: index, change_id: row["id"].to_s.start_with?("explicit-") ? nil : row["id"], name: name }
          if stopped
            outcomes << outcome.merge(status: "not_run")
            next
          end
          if name.match?(LEDGER_NEUTRAL)
            outcomes << outcome.merge(status: "skipped", reason: "No ledger effect")
            next
          end
          definition = Mcp::Catalog.all[name]
          read = definition&.dig(:annotations, :readOnlyHint)
          if definition.nil? || name.match?(EXTERNAL) || (read && !name.start_with?("preview_"))
            outcomes << outcome.merge(status: "not_simulable", reason: "This operation cannot be rehearsed")
            stopped = true
            next
          end
          begin
            args = resolve(row.fetch("arguments"), results)
            args = read ? args.except("idempotency_key") : args.merge("idempotency_key" => "verification:#{SecureRandom.uuid}")
            result = ActiveRecord::Base.transaction(requires_new: true) { execute(name, args) }
            results[row["id"]] = result.as_json
            outcomes << outcome.merge(status: "simulated")
          rescue Api::Input::Invalid, Api::Access::Forbidden, ActiveRecord::RecordInvalid, ActiveRecord::RecordNotFound,
            ActiveRecord::RecordNotDestroyed, Money::ConversionError, KeyError => error
            outcomes << outcome.merge(status: "failed", error: error.message.truncate(500))
            stopped = true
          end
        end
        state = Account::LedgerState.tokens(candidate_ids)
        changed = candidate_ids.select { |id| state[id] != before_state[id] }
        readings = Account::BalanceProbe.read((changed + target_ids).uniq, dates: dates)
        consolidated = consolidation_tokens(cutoffs)
        raise ActiveRecord::Rollback
      end
      [ outcomes, readings, state, consolidated ]
    end

    def execute(name, args)
      Current.set(session: access.user.sessions.build) do
        Time.use_zone(access.user.family.timezone) do
          Api::DailyOperations.new(access: access).call(name, args)
        end
      end
    end

    def resolve(value, results)
      case value
      when Hash then value.transform_values { |item| resolve(item, results) }
      when Array then value.map { |item| resolve(item, results) }
      when String
        match = Mcp::ChangeSet::REFERENCE.match(value)
        return value unless match
        result = results[match[1]]
        raise Api::Input::Invalid, "Pending reference to an operation that was not rehearsed" unless result
        match[2].split(".").reduce(result) do |node, key|
          if node.is_a?(Hash) && node.key?(key) then node.fetch(key)
          elsif node.is_a?(Array) && key.match?(/\A\d+\z/) && key.to_i < node.size then node.fetch(key.to_i)
          else raise Api::Input::Invalid, "Pending result field does not exist"
          end
        end
      else value
      end
    end

    def account!(id)
      raise ActiveRecord::RecordNotFound unless UuidFormat.valid?(id)
      account = access.accounts.find(id)
      access.require_account!(account, :read)
      account
    end

    def account_report(account, before, after, target, state_token)
      after ||= before
      error = before&.error || after&.error
      report = { account_id: account.id, name: account.name, currency: account.currency, strategy: before&.strategy,
        date: (target&.dig(:date) || Date.current).iso8601, balance_before: decimal(before&.balance), balance_after: decimal(after&.balance),
        net_change: nil, target_balance: target && decimal(target[:balance]), difference: nil, balanced: nil,
        state_token: state_token, error: error }
      return report if error || before.nil? || after.nil?

      report[:net_change] = decimal(after.balance - before.balance)
      if target
        difference = after.balance - target[:balance]
        report[:difference] = decimal(difference)
        report[:balanced] = difference.zero?
      end
      if before.strategy == "reverse"
        report[:strategy_note] = "Reverse history: the current balance is anchored, so movements shift earlier balances instead of today's."
      end
      report
    end

    # Changes to movements covered by a consolidation are allowed, but the
    # user must know a verified period is being reopened.
    def consolidation_tokens(cutoffs)
      cutoffs.to_h { |account_id, as_of| [ account_id, Account::LedgerState.tokens([ account_id ], through: as_of)[account_id] ] }
    end

    def consolidation_warnings(cutoffs, before, after, accounts)
      cutoffs.filter_map do |account_id, as_of|
        next if before[account_id] == after[account_id]

        { type: "consolidated_period", account_id: account_id, account_name: accounts[account_id]&.name, as_of: as_of.iso8601,
          message: "Changes movements dated on or before the consolidation of #{as_of.iso8601}; that consolidation will be reported as affected." }
      end
    end

    def decimal(value)
      value&.to_d&.to_s("F")
    end
end
