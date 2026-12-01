require "test_helper"

class HouseholdContributionTest < ActiveSupport::TestCase
  setup do
    @family = families(:dylan_family)
    @admin = users(:family_admin)
    @member = users(:family_member)
    @account = @family.accounts.create!(name: "Hipoteca", owner: @admin, balance: 0, currency: "USD", accountable: Depository.new)
    @account.share_with!(@member, permission: "full_control")
    @account.replace_household_members!([ { user_id: @admin.id }, { user_id: @member.id } ])
  end

  test "both legs are named after the contributor and renamed when the contributor changes" do
    personal = @family.accounts.create!(name: "Jakob checking", owner: @member, balance: 1000, currency: "USD", accountable: Depository.new)
    transfer = Transfer::Creator.new(family: @family, source_account_id: personal.id, destination_account_id: @account.id,
      date: Date.current, amount: 350).create
    contribution = @account.household_contributions.find_by!(inflow_transaction: transfer.inflow_transaction)

    assert_equal [ "Contribution · Jakob" ] * 2, legs_names(transfer)

    contribution.update!(contributor: @admin)
    assert_equal [ "Contribution · Bob" ] * 2, legs_names(transfer)
    assert transfer.inflow_transaction.entry.reload.locked?(:name)
  end

  test "the name follows the family locale and falls back when there is no first name" do
    @family.update!(locale: "es")
    @member.update_columns(first_name: nil)
    inflow = @account.entries.create!(name: "Ingreso", date: Date.current, amount: -100, currency: "USD", entryable: Transaction.new)
    @account.household_contributions.create!(inflow_transaction: inflow.transaction, contributor: @member, purpose: "common")

    assert_equal "Aportación · Dylan", inflow.reload.name

    @member.update_columns(last_name: nil)
    assert_equal "Aportación · jakobdylan", HouseholdContribution.find_by!(inflow_transaction: inflow.transaction).normalized_name
  end

  private
    def legs_names(transfer)
      [ transfer.inflow_transaction, transfer.outflow_transaction ].map { |transaction| transaction.entry.reload.name }
    end
end
