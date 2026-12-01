# The amount each member agreed to put into the household's common fund every
# month; the household page shows what is still pending against it.
class AddMonthlyContributionToHouseholdMembers < ActiveRecord::Migration[8.1]
  def change
    add_column :household_members, :monthly_contribution, :decimal, precision: 19, scale: 4
    add_check_constraint :household_members, "monthly_contribution IS NULL OR monthly_contribution >= 0",
      name: "household_members_monthly_contribution_not_negative"
  end
end
