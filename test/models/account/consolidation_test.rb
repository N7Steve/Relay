require "test_helper"

class Account::ConsolidationTest < ActiveSupport::TestCase
  setup do
    @user = users(:family_admin)
    @account = Account.create_and_sync({ name: "Consolidated checking", balance: 500, currency: "USD", accountable_type: "Depository",
      owner: @user, family: @user.family }, opening_balance_date: 40.days.ago.to_date)
    @old = movement("Rent", "200", 20.days.ago.to_date)
    @recent = movement("Books", "30", 8.days.ago.to_date)
  end

  test "is declared only when Relay's recalculated balance matches to the cent" do
    error = assert_raises(Account::Consolidation::BalanceMismatch) { declare(15.days.ago.to_date, "300.01") }
    assert_includes error.message, "0.01"

    point = declare(15.days.ago.to_date, "300")

    assert_nil point.window_start
    assert_equal [ @account.entries.where("date <= ?", 15.days.ago.to_date).count ], [ point.entries_count ]
    assert_includes point.snapshot.map { |row| row["entry_id"] }, @old.id
  end

  test "reports retroactive changes without blocking them, and propagates to later points" do
    first = declare(15.days.ago.to_date, "300")
    second = declare(5.days.ago.to_date, "270")
    assert_equal first.as_of + 1, second.window_start
    recalculate
    assert_equal %w[intact intact], statuses.map { |row| row[:status] }

    @old.update!(name: "Rent December")
    statuses = self.statuses

    assert_equal %w[affected affected_by_earlier], statuses.map { |row| row[:status] }
    change = statuses.first[:changes][:modified].sole
    assert_equal [ { field: "name", before: "Rent", after: "Rent December" } ], change[:changes]
    assert_equal first, statuses.last[:affected_by]
  end

  test "an amount change moves the balance on the consolidated date" do
    declare(5.days.ago.to_date, "270")
    @recent.update!(amount: 35)
    recalculate

    row = statuses.sole
    assert_equal "affected", row[:status]
    assert_equal "-5.0", row[:balance_difference].to_s("F")
    assert_equal "30.0", row[:changes][:modified].sole[:changes].sole[:before]
  end

  test "movements added or deleted in a consolidated window are reported" do
    declare(5.days.ago.to_date, "270")
    @recent.destroy!
    movement("Late entry", "1", 6.days.ago.to_date)

    changes = statuses.sole[:changes]
    assert_equal [ 0, 1, 1 ], changes.values_at(:modified_count, :deleted_count, :added_count)
    assert_equal "Books", changes[:deleted].sole[:name]
  end

  private
    def movement(name, amount, date)
      @account.entries.create!(name: name, date: date, amount: amount.to_d, currency: "USD", entryable: Transaction.new)
    end

    def declare(as_of, balance)
      Account::Consolidation.declare!(account: @account, as_of: as_of, balance: balance.to_d, created_by: @user, channel: "web")
    end

    def statuses
      Account::Consolidation.statuses(@account, viewer: @user)
    end

    def recalculate
      Account::Recalculator.new(@account).recalculate
    end
end
