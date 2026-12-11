# Bank evidence: the original movements a bank reported, kept as cumulative,
# deduplicated history with provenance. It is a separate layer from Relay's
# ledger: it never creates, changes or conditions entries, balances,
# valuations or reports, and keeps no correspondence with them. Reconciling
# both is an activity of the user or an agent, done with the existing tools.
module BankEvidence
  # An ingestion was refused as a whole; nothing was written.
  class Invalid < StandardError
    attr_reader :errors

    def initialize(message, errors: [])
      @errors = errors
      super(errors.any? ? "#{message}: #{errors.first(10).join('; ')}" : message)
    end
  end

  def self.table_name_prefix
    "bank_evidence_"
  end

  def self.known_currency?(code)
    code.is_a?(String) && code.match?(/\A[A-Z]{3}\z/) && Money::Currency.all.key?(code.downcase)
  end
end
