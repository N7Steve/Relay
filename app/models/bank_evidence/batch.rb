# One ingestion into a source: who sent it, through which channel and what
# came out (inserted, duplicates, duplicates whose payload differed). Batches
# are provenance, so they are never edited or deleted on their own; only
# deleting the whole source removes them.
class BankEvidence::Batch < ApplicationRecord
  CHANNELS = %w[web api mcp system].freeze

  belongs_to :family
  belongs_to :source, class_name: "BankEvidence::Source", inverse_of: :batches
  belongs_to :submitted_by, class_name: "User", optional: true
  has_many :records, class_name: "BankEvidence::Record", inverse_of: :batch

  validates :channel, inclusion: { in: CHANNELS }
  validates :payload_sha256, presence: true

  before_update { raise ActiveRecord::ReadOnlyRecord, "Bank evidence batches are immutable" }
  before_destroy { raise ActiveRecord::ReadOnlyRecord, "Bank evidence is removed only with its source" }

  scope :newest_first, -> { order(created_at: :desc, id: :desc) }
end
