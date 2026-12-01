# Contributions are now named after their contributor ("Aportación · Daniel")
# instead of the household account. Renames both legs of every existing
# contribution through the model, since first names are encrypted. Each record
# runs in its own savepoint: one that cannot be normalized keeps its name and
# is logged, and the rest still move on.
class RenameHouseholdContributionsAfterContributor < ActiveRecord::Migration[8.1]
  def up
    HouseholdContribution.includes(:contributor, account: :family).find_each do |contribution|
      HouseholdContribution.transaction(requires_new: true) { contribution.normalize_legs! }
    rescue StandardError => error
      DebugLogEntry.capture(category: "household", level: "warn", source: "household_contribution",
        message: "Household contribution not renamed: #{error.message}", account: contribution.account,
        metadata: { contribution_id: contribution.id })
    end
  end

  # The previous names are not kept; contributions stay named after their contributor.
  def down
  end
end
