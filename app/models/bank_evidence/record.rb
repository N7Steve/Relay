# A bank movement exactly as the bank reported it. Records are evidence: they
# are never edited, and they are deleted only together with their source.
# The exception is a pending record (an authorization the bank has not booked
# yet): the Enable Banking sync deletes it once the bank stops listing it as
# pending, because it was booked or cancelled (see #discard_stale_pending).
# They keep no link to Relay entries; matching them is left to the reader.
class BankEvidence::Record < ApplicationRecord
  belongs_to :family
  belongs_to :source, class_name: "BankEvidence::Source", inverse_of: :records
  belongs_to :batch, class_name: "BankEvidence::Batch", inverse_of: :records

  before_update { raise ActiveRecord::ReadOnlyRecord, "Bank evidence records are immutable" }
  before_destroy { raise ActiveRecord::ReadOnlyRecord, "Bank evidence is removed only with its source" }

  scope :pending, -> { where(pending: true) }
  scope :booked, -> { where(pending: false) }
  scope :chronological, -> { order(:booked_on, :created_at, :id) }
  scope :reverse_chronological, -> { order(booked_on: :desc, created_at: :desc, id: :desc) }

  # Must match the trigram expression index, including spaces between present fields.
  SEARCH_TEXT_SQL = <<~SQL.squish.freeze
    COALESCE(description || ' ', '') || COALESCE(counterparty_name || ' ', '') ||
    COALESCE(remittance_information || ' ', '') || COALESCE(bank_reference || ' ', '') ||
    COALESCE(counterparty_account, '')
  SQL

  def self.matching(text)
    where("(#{SEARCH_TEXT_SQL}) ILIKE ?", "%#{sanitize_sql_like(text)}%")
  end

  def credit?
    direction == "credit"
  end

  # The amount with Relay's ledger sign (positive = outflow, negative =
  # inflow), to compare with Relay movements without converting by hand.
  def ledger_amount
    credit? ? -amount : amount
  end

  def raw
    raw_payload && JSON.parse(raw_payload)
  end

  # The stored fields still produce the digest computed at ingestion.
  def intact?
    BankEvidence::Item.content_digest(attributes.slice(*BankEvidence::Item::DIGEST_FIELDS, "pending"), raw_payload) == content_digest
  end
end
