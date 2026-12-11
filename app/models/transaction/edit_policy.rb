# frozen_string_literal: true

# What a user may change on one movement through the API (Relay web, the
# Android app, MCP), and what stays closed because something else owns it:
#
#   * loan_contract -- a contract-managed loan's own movement: the interest it
#     posts, its instalment and its prepayments, both legs of their transfers
#     (the paying account's side too). Notes and the user's own tags only;
#     never deleted, renamed, re-dated, excluded or re-categorized. The loan
#     writes them (Loan::ContractWrites); see Entry::LoanContractGuard.
#   * scheduled -- a movement an Agenda series confirmed: its name and date are
#     the series', and it is undone from Agenda (retract), not deleted. Its
#     amount may be corrected on that one occurrence; the series keeps its own.
#   * household_contribution -- a contribution to a household account, both
#     legs: Relay names it and it carries no category, merchant or sharing.
#
# The same answer feeds `editable_fields`, `deletable` and `locked_by` in the
# transaction JSON and the checks of every API write, so clients never offer
# what the server would refuse.
class Transaction::EditPolicy
  LOCKS = %w[loan_contract scheduled household_contribution].freeze
  # "Más opciones" of a movement: set with the update_transaction action.
  OPTION_FIELDS = %w[excluded import_protected forecast_behavior].freeze
  CONTRACT_FIELDS = %w[notes tag_ids].freeze
  CLOSED_FIELDS = {
    "scheduled" => %w[name date],
    "household_contribution" => %w[name category_id merchant_id shared_expense]
  }.freeze

  class << self
    # Locks of a page of transactions, in a handful of queries.
    # @return [Hash{String => Array<String>}] transaction id => locks, strongest first
    def locks_for(transactions)
      transactions = Array(transactions).compact
      return {} if transactions.empty?

      counterparts = transactions.to_h { |transaction| [ transaction.id, counterpart_of(transaction) ] }
      entries = (transactions + counterparts.values.compact).filter_map(&:entry).uniq(&:id)
      contract = contract_entry_ids(entries)
      scheduled = scheduled_entry_ids(transactions.filter_map(&:entry).map(&:id))
      contributions = HouseholdContribution
        .where(inflow_transaction_id: transactions.flat_map { |transaction| contribution_inflow_ids(transaction) }.uniq)
        .pluck(:inflow_transaction_id).to_set

      transactions.to_h do |transaction|
        legs = [ transaction.entry, counterparts[transaction.id]&.entry ].compact
        locks = []
        locks << "loan_contract" if legs.any? { |entry| contract.include?(entry.id) }
        locks << "scheduled" if transaction.entry && scheduled.include?(transaction.entry.id)
        locks << "household_contribution" if contribution_inflow_ids(transaction).any? { |id| contributions.include?(id) }
        [ transaction.id, locks ]
      end
    end

    private
      def counterpart_of(transaction)
        transfer = transaction.paired_transfer
        return unless transfer

        transfer.inflow_transaction_id == transaction.id ? transfer.outflow_transaction : transfer.inflow_transaction
      end

      # The household inflow a movement is or pays into (HouseholdContribution#legs).
      def contribution_inflow_ids(transaction)
        outflow_of = transaction.transfer_as_outflow
        [ transaction.id, (outflow_of.inflow_transaction_id if outflow_of&.confirmed?) ].compact
      end

      # Entry::LoanContractGuard#loan_contract_entry? for many entries.
      def contract_entry_ids(entries)
        managed = Account.where(id: entries.map(&:account_id).uniq, accountable_type: "Loan")
          .where(accountable_id: Loan.where(interest_tracking: true).select(:id)).pluck(:id).to_set
        on_loans = entries.select { |entry| managed.include?(entry.account_id) }
        return Set.new if on_loans.empty?

        ids = on_loans.map(&:id)
        (on_loans.select { |entry| entry.source == Loan::InterestLedger::SOURCE }.map(&:id) +
          ScheduledPaymentEntry.where(entry_id: ids).pluck(:entry_id) +
          ScheduledPaymentEntry.where(transfer_entry_id: ids).pluck(:transfer_entry_id) +
          Loan::Prepayment.where(entry_id: ids).pluck(:entry_id)).to_set
      end

      def scheduled_entry_ids(ids)
        return Set.new if ids.empty?

        (ScheduledPaymentEntry.where(entry_id: ids).pluck(:entry_id) +
          ScheduledPaymentEntry.where(transfer_entry_id: ids).pluck(:transfer_entry_id)).to_set
      end
  end

  attr_reader :transaction, :locks

  # `locks` and `split_parent` may come precomputed for a page of the list.
  def initialize(transaction, access:, locks: nil, split_parent: nil)
    @transaction = transaction
    @access = access
    @locks = locks || self.class.locks_for([ transaction ]).fetch(transaction.id, [])
    @split_parent = split_parent
  end

  def locked_by
    locks.first
  end

  def locked?(lock)
    locks.include?(lock)
  end

  def editable_fields
    @editable_fields ||= compute_editable_fields
  end

  # Deleting needs full control of the movement (and of both legs of a
  # transfer); a loan's or Agenda's movement is undone where it was made.
  def deletable?
    return false if entry.split_child? || native_operation? || locked?("loan_contract") || locked?("scheduled")
    return false unless access.allowed?(account, :write)

    transfer.nil? || transfer_legs.all? { |leg| access.allowed?(leg.entry.account, :write) }
  end

  # Refuses a change to any field the lock keeps closed. Ordinary movements
  # keep the checks of each write path (permissions, splits, transfers).
  # @param fields [Array<String>] API field names being changed
  def authorize_change!(fields)
    return unless restricted?

    closed = normalize(fields) - editable_fields
    closed -= [ "household_adjustment", "household_user_ids" ] unless locked?("loan_contract")
    return if closed.empty?

    raise Api::Access::Forbidden, "#{reason_message} (#{closed.sort.join(', ')})"
  end

  def authorize_destroy!
    return if !restricted? || deletable?

    raise Api::Access::Forbidden, reason_message
  end

  # Whether a paired transfer as a whole may be changed (update_transfer).
  # Notes and tags only on a loan's contract; Relay keeps a contribution's name.
  def authorize_transfer_change!(fields)
    return unless locked?("loan_contract") || locked?("scheduled")

    allowed = locked?("loan_contract") ? %w[notes tag_ids] : %w[notes tag_ids category_id amount]
    closed = fields.map(&:to_s) - %w[transfer_id idempotency_key] - allowed
    raise Api::Access::Forbidden, "#{reason_message} (#{closed.sort.join(', ')})" if closed.any?
  end

  def authorize_transfer_removal!
    raise Api::Access::Forbidden, reason_message if locked?("loan_contract") || locked?("scheduled")
  end

  def reason_message
    case locked_by
    when "loan_contract" then "This movement belongs to the loan's contract; only its notes and tags can change"
    when "scheduled" then "This movement was confirmed from Agenda; its name and date are its schedule's. Change or retract it from there"
    when "household_contribution" then "Relay names household contributions; their name and category cannot change"
    else "This movement cannot be changed"
    end
  end

  private
    attr_reader :access

    # A managed portfolio's own operation has no lock row, but its owner
    # (update_managed_portfolio_value, the transfer) changes it, as clients
    # are told through editable_fields and deletable.
    def restricted?
      locks.any? || native_operation?
    end

    def entry
      transaction.entry
    end

    def account
      entry.account
    end

    def transfer
      transaction.paired_transfer
    end

    def transfer_legs
      [ transfer.inflow_transaction, transfer.outflow_transaction ]
    end

    def native_operation?
      transaction.native_managed_operation.present?
    end

    def split_parent?
      @split_parent.nil? ? entry.split_parent? : @split_parent
    end

    def compute_editable_fields
      return [] if entry.split_child? || !access.allowed?(account, :annotate)
      return [ "notes" ] if native_operation?
      return CONTRACT_FIELDS.dup if locked?("loan_contract")

      fields = %w[notes tag_ids]
      fields << "merchant_id" unless transfer
      fields << "category_id" if !transfer || transfer_legs.all? { |leg| access.allowed?(leg.entry.account, :annotate) }
      if access.allowed?(account, :write)
        fields << "name"
        unless transfer
          fields += %w[date amount shared_expense] unless split_parent?
          fields += split_parent? ? %w[import_protected forecast_behavior] : OPTION_FIELDS
        end
      end
      fields - locks.flat_map { |lock| CLOSED_FIELDS.fetch(lock, []) }
    end

    # API keys to the field names editable_fields uses.
    def normalize(fields)
      fields.map(&:to_s).filter_map do |field|
        case field
        when "transaction_id", "idempotency_key", "user_modified" then nil
        when "description" then "name"
        when "nature" then "amount"
        when "currency" then locked?("scheduled") ? "currency" : "amount"
        else field
        end
      end.uniq
    end
end
