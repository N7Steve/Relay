# Where bank evidence comes from: one bank account as the bank sees it. It may
# be linked to one Relay account, which only decides who can read and feed it;
# the account's movements, balances and settings never depend on the source.
# Deleting or unlinking the account keeps the evidence (account_id nullifies).
class BankEvidence::Source < ApplicationRecord
  belongs_to :family
  belongs_to :account, optional: true
  belongs_to :owner, class_name: "User", optional: true
  belongs_to :enable_banking_account, optional: true

  has_many :batches, class_name: "BankEvidence::Batch", inverse_of: :source, dependent: :delete_all
  has_many :records, class_name: "BankEvidence::Record", inverse_of: :source, dependent: :delete_all

  normalizes :name, :institution_name, :account_identifier, with: ->(value) { value.to_s.squish.presence }
  normalizes :currency, with: ->(value) { value.to_s.strip.upcase }

  validates :name, presence: true, length: { maximum: 120 }
  validates :institution_name, length: { maximum: 120 }
  validates :account_identifier, length: { maximum: 64 }
  validates :account_id, uniqueness: { message: :taken }, allow_nil: true
  validates :enable_banking_account_id, uniqueness: { message: :taken }, allow_nil: true
  validate :currency_is_known
  validate :account_belongs_to_family, if: :account_id_changed?
  validate :owner_belongs_to_family, if: :owner_id_changed?
  validate :enable_banking_account_belongs_to_family, if: :enable_banking_account_id_changed?
  validate :enable_banking_iban_matches, if: :enable_banking_account_id_changed?
  validate :enable_banking_iban_is_linked_once, if: :enable_banking_account_id_changed?

  scope :active, -> { where(archived: false) }
  scope :alphabetically, -> { order(Arel.sql("LOWER(name)"), :id) }

  # Count and booked date range of each source's records, in one query.
  def self.record_stats(ids)
    BankEvidence::Record.where(source_id: ids).group(:source_id)
      .pluck(:source_id, Arel.sql("COUNT(*)"), Arel.sql("MIN(booked_on)"), Arel.sql("MAX(booked_on)"))
      .to_h { |id, count, first, last| [ id, { records: count, first_booked_on: first, last_booked_on: last } ] }
  end

  def enable_banking_item
    enable_banking_account&.enable_banking_item
  end

  def connected_to_enable_banking?
    enable_banking_account_id.present?
  end

  def enable_banking_iban_mismatch?
    source_iban = EnableBankingAccount.normalize_iban(account_identifier)
    provider_iban = enable_banking_account&.evidence_identity&.first
    source_iban.present? && provider_iban.present? && source_iban != provider_iban
  end

  def latest_balance_observation
    batch_amount, batch_date = batches.where.not(balance_amount: nil)
      .order(Arel.sql("balance_date DESC NULLS LAST"), created_at: :desc, id: :desc).pick(:balance_amount, :balance_date)
    record_amount, record_date = records.booked.where(currency: currency).where.not(balance_after: nil)
      .reverse_chronological.pick(:balance_after, :booked_on)
    observation = if record_date && (!batch_date || record_date > batch_date)
      { amount: record_amount, date: record_date, currency: currency, origin: "record" }
    elsif batch_amount
      { amount: batch_amount, date: batch_date, currency: currency, origin: "batch" }
    end

    provider = enable_banking_account
    if provider&.current_balance && !enable_banking_iban_mismatch? &&
        [ provider.current_balance, provider.currency ] != observation&.values_at(:amount, :currency)
      return { amount: provider.current_balance, date: nil, currency: provider.currency, origin: "provider" }
    end

    observation
  end

  # Deletes the pending records the bank no longer lists as pending (booked or
  # cancelled). `current_digests` are the content digests of the pending items
  # of a complete fetch; those records stay, so resending them is a duplicate.
  def discard_stale_pending!(current_digests)
    records.pending.where.not(content_digest: current_digests.to_a).delete_all
  end

  # Records the items as one batch, all or nothing. Lines already kept are
  # counted as duplicates and never overwritten. See BankEvidence::Ingestion.
  def ingest!(items, **provenance)
    BankEvidence::Ingestion.new(self, items, **provenance).call
  end

  private
    def enable_banking_iban_matches
      if enable_banking_iban_mismatch?
        errors.add(:enable_banking_account, I18n.t("enable_banking_items.errors.account_iban_mismatch"))
      end
    end

    def enable_banking_iban_is_linked_once
      iban, bank_currency = enable_banking_account&.evidence_identity
      return if iban.blank? || family.blank?

      other_ibans = family.bank_evidence_sources.where.not(id: id).joins(:enable_banking_account)
        .where(enable_banking_accounts: { currency: bank_currency }).pluck("enable_banking_accounts.iban")
      if other_ibans.any? { |value| EnableBankingAccount.normalize_iban(value) == iban }
        errors.add(:enable_banking_account, I18n.t("enable_banking_items.errors.account_iban_already_linked"))
      end
    end

    def currency_is_known
      errors.add(:currency, :invalid) unless BankEvidence.known_currency?(currency)
    end

    def account_belongs_to_family
      errors.add(:account, :invalid) if account && account.family_id != family_id
    end

    def owner_belongs_to_family
      errors.add(:owner, :invalid) if owner && owner.family_id != family_id
    end

    def enable_banking_account_belongs_to_family
      return unless enable_banking_account

      errors.add(:enable_banking_account, :invalid) if enable_banking_account.enable_banking_item&.family_id != family_id
    end
end
