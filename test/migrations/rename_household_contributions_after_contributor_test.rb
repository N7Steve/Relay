require "test_helper"
require Rails.root.join("db/migrate/20261201150000_rename_household_contributions_after_contributor")

class RenameHouseholdContributionsAfterContributorTest < ActiveSupport::TestCase
  test "renames both legs of every contribution after its contributor and keeps going past a failing one" do
    family = families(:dylan_family)
    family.update!(locale: "es")
    admin, member = users(:family_admin), users(:family_member)
    account = family.accounts.create!(name: "Hipoteca", owner: admin, balance: 0, currency: "EUR", accountable: Depository.new)
    account.share_with!(member, permission: "full_control")
    account.replace_household_members!([ { user_id: admin.id }, { user_id: member.id } ])
    personal = family.accounts.create!(name: "Jakob", owner: member, balance: 1000, currency: "EUR", accountable: Depository.new)
    transfer = Transfer::Creator.new(family: family, source_account_id: personal.id, destination_account_id: account.id,
      date: Date.current, amount: 350).create
    deposit = account.entries.create!(name: "Ingreso", date: Date.current, amount: -100, currency: "EUR", entryable: Transaction.new)
    account.household_contributions.create!(inflow_transaction: deposit.transaction, contributor: admin, purpose: "common")
    entries = [ transfer.inflow_transaction.entry, transfer.outflow_transaction.entry, deposit ]
    entries.each { |entry| entry.update_columns(name: "Aportación · Hipoteca") }
    amounts = entries.map { |entry| entry.reload.amount }

    # A record that cannot be renamed is logged and skipped; the migration goes on.
    HouseholdContribution.any_instance.stubs(:normalize_legs!).raises(StandardError, "boom")
    assert_difference -> { DebugLogEntry.count }, HouseholdContribution.count do
      migrate_up
    end
    assert_equal [ "Aportación · Hipoteca" ] * 3, entries.map { |entry| entry.reload.name }
    HouseholdContribution.any_instance.unstub(:normalize_legs!)

    migrate_up
    assert_equal [ "Aportación · Jakob", "Aportación · Jakob", "Aportación · Bob" ], entries.map { |entry| entry.reload.name }
    assert_equal amounts, entries.map(&:amount)
  end

  private
    def migrate_up
      ActiveRecord::Migration.suppress_messages { RenameHouseholdContributionsAfterContributor.new.up }
    end
end
