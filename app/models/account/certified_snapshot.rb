# The movements an account consolidation certifies. On top of what a review
# point compares, it keeps everything else that changes how a movement is
# interpreted: expense sharing, household splits and contributions, forecast
# behaviour and the terms of a trade.
#
# Technical data never counts as a change: bank references in the notes
# (Entry::BankReferenceNotes), posting status, provider metadata, and the
# generated names of valuations.
class Account::CertifiedSnapshot < Account::CurationSnapshot
  SHARING_FIELDS = %w[shared_expense household_user_ids household_adjustment household_contributor_id household_contribution_purpose].freeze
  TRADE_FIELDS = %w[qty price security_id].freeze
  COMPARED_FIELDS = (Account::CurationSnapshot::COMPARED_FIELDS + SHARING_FIELDS + %w[forecast_behavior investment_activity_label] + TRADE_FIELDS).freeze
  ASSOCIATIONS = (Account::CurationSnapshot::ASSOCIATIONS + %i[recorded_household_contribution]).freeze

  def self.row(entry)
    transaction = entry.transaction? ? entry.entryable : nil
    trade = entry.trade? ? entry.entryable : nil
    contribution = transaction&.recorded_household_contribution
    super.merge(
      "notes" => entry.notes,
      "shared_expense" => transaction&.shared_expense,
      "household_user_ids" => transaction&.household_user_ids,
      "household_adjustment" => transaction&.household_adjustment,
      "household_contributor_id" => contribution&.contributor_id,
      "household_contribution_purpose" => contribution&.purpose,
      "forecast_behavior" => transaction&.forecast_behavior,
      "investment_activity_label" => (transaction || trade)&.investment_activity_label,
      "qty" => trade&.qty&.to_d&.to_s("F"),
      "price" => trade&.price&.to_d&.to_s("F"),
      "security_id" => trade&.security_id
    )
  end

  private
    # Snapshots taken before 23 December 2026 lack the fields only this class
    # keeps and hold their notes truncated: only what they recorded is compared.
    def field_changes(row, now)
      now = now.merge("notes" => now["notes"]&.truncate(NOTES_LIMIT)) unless row.key?("forecast_behavior")
      super
    end

    def comparable(field, row)
      value = row[field]
      case field
      when "name" then row["entryable_type"] == "Valuation" ? nil : super
      when "notes" then Entry::BankReferenceNotes.interpretive(value)
      when "household_user_ids" then value&.sort
      when "qty", "price" then value&.to_d
      else super
      end
    end

    def display(field, row, value)
      case field
      when "household_user_ids" then value&.map { |id| { id: id, name: member_names[id] } }
      when "household_contributor_id" then { id: value, name: value && member_names[value] }
      when "security_id" then { id: value, name: value && Security.find_by(id: value)&.ticker }
      when "qty", "price" then value&.to_s("F")
      else super
      end
    end

    def member_names
      @member_names ||= @account.family.users.to_h { |user| [ user.id, user.display_name ] }
    end
end
