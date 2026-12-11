# A movement confirmed from Agenda keeps the name, date, currency and account
# its series gave it, whatever path the change comes from: a rule, a bulk edit,
# a classic form, a bank sync or a transfer edit. It is changed or undone from
# its schedule (see Transaction::EditPolicy, which tells the API clients the
# same). Its amount is the one exception: the user may correct what was really
# charged on that one occurrence, and the series keeps its own amount.
#
# Allowed outside Agenda:
#   * the name Relay itself gives household contributions and managed portfolio
#     operations (`relay_naming`, native operations);
#   * a loan's own flows (Loan::ContractWrites).
#
# Agenda renames its movements with update_columns, which skips validations.
module Entry::AgendaGuard
  extend ActiveSupport::Concern

  AGENDA_COLUMNS = %w[name date currency account_id].freeze

  included do
    attr_accessor :relay_naming

    # Movements an Agenda series confirmed, either leg of a transfer included.
    scope :from_agenda, -> {
      where(id: ScheduledPaymentEntry.where.not(entry_id: nil).select(:entry_id))
        .or(where(id: ScheduledPaymentEntry.where.not(transfer_entry_id: nil).select(:transfer_entry_id)))
    }
    scope :not_from_agenda, -> {
      where.not(id: ScheduledPaymentEntry.where.not(entry_id: nil).select(:entry_id))
        .where.not(id: ScheduledPaymentEntry.where.not(transfer_entry_id: nil).select(:transfer_entry_id))
    }

    validate :agenda_movement_unchanged, on: :update
  end

  private
    def agenda_movement_unchanged
      closed = changes.keys & AGENDA_COLUMNS
      closed -= %w[name] if relay_naming || (transaction? && entryable&.native_managed_operation.present?)
      return if closed.empty? || Loan::ContractWrites.allowed?
      return unless ScheduledPaymentEntry.where(entry_id: id).or(ScheduledPaymentEntry.where(transfer_entry_id: id)).exists?

      errors.add(:base, :scheduled_payment_locked)
    end
end
