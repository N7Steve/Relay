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
    error = assert_raises(Account::Consolidation::BalanceMismatch) { declare(15, "300.01") }
    assert_includes error.message, "0.01"
    assert_empty @account.consolidations

    point = declare(15, "300")

    assert_not point.partial?
    assert_equal @account.entries.where("date <= ?", 15.days.ago.to_date).count, point.entries_count
    assert_includes point.snapshot.map { |row| row["entry_id"] }, @old.id
  end

  test "a new consolidation certifies the whole history and inherits nothing from affected ones" do
    first = declare(15, "300")
    @old.update!(name: "Rent December")
    assert_equal [ "affected" ], statuses

    second = declare(5, "270")

    assert_nil second.window_start
    assert_includes second.snapshot.map { |row| row["entry_id"] }, @old.id
    assert_equal %w[current superseded], statuses
    assert_equal [ second, first ], assess.map { |row| row[:consolidation] }, "the superseded one stays for audit"
    assert_equal "Rent", first.reload.snapshot.find { |row| row["entry_id"] == @old.id }["name"], "as it was certified"
  end

  test "a later change to any movement of the certified history affects the reference" do
    declare(15, "300")
    second = declare(5, "270")

    @old.transaction.update!(category: categories(:food_and_drink))

    reference = assess.first
    assert_equal [ second, "affected" ], reference.values_at(:consolidation, :status)
    assert_equal "category_id", reference[:changes][:modified].sole[:changes].sole[:field]
    assert_equal "superseded", assess.last[:status]
  end

  test "movements dated after the certified date do not affect it" do
    declare(5, "270")
    later = movement("Groceries", "12", 4.days.ago.to_date)
    later.update!(name: "Supermarket", amount: 15)
    later.destroy!

    assert_equal [ "current" ], statuses
  end

  test "moving a movement across the certified date affects it" do
    declare(5, "270")
    @recent.update!(date: 4.days.ago.to_date)

    assert_equal 1, assess.sole[:changes][:deleted_count]
    assert_equal [ "affected" ], statuses
  end

  test "an amount change affects it and moves the balance on the certified date" do
    declare(5, "270")
    @recent.update!(amount: 35)
    recalculate

    row = assess.sole
    assert_equal [ "affected", false, "-5.0" ], [ row[:status], row[:balanced], row[:balance_difference].to_s("F") ]
    assert_equal "30.0", row[:changes][:modified].sole[:changes].sole[:before]
  end

  test "movements added or deleted in the certified period affect it" do
    declare(5, "270")
    @recent.destroy!
    movement("Late entry", "1", 6.days.ago.to_date)

    row = assess.sole
    assert_equal "affected", row[:status]
    assert_equal [ 0, 1, 1 ], row[:changes].values_at(:modified_count, :deleted_count, :added_count)
    assert_equal "Books", row[:changes][:deleted].sole[:name]
  end

  test "tags, sharing, forecast behaviour and transfers affect it" do
    tag = @user.family.tags.create!(name: "Trip", user: @user)
    savings = Account.create_and_sync({ name: "Savings", balance: 0, currency: "USD", accountable_type: "Depository", owner: @user,
      family: @user.family }, opening_balance_date: 40.days.ago.to_date)
    {
      "tag_ids" => -> { @old.transaction.update!(tags: [ tag ]) },
      "shared_expense" => -> { @old.transaction.update!(shared_expense: true) },
      "forecast_behavior" => -> { @old.transaction.update!(forecast_behavior: "exceptional_once") },
      "excluded" => -> { @old.update!(excluded: true) },
      "transfer_id" => -> {
        inflow = savings.entries.create!(name: "Rent", date: @old.date, amount: -200, currency: "USD", entryable: Transaction.new)
        Transfer.create!(outflow_transaction: @old.transaction, inflow_transaction: inflow.transaction, status: "confirmed")
      }
    }.each do |field, change|
      declare(5, "270")
      assert_equal "current", statuses.first
      change.call
      assert_equal "affected", statuses.first, field
      assert_equal [ field ], assess.first[:changes][:modified].sole[:changes].map { |item| item[:field] }
    end
  end

  test "bank references and the posting of a hold do not affect it, the user's notes do" do
    @old.update!(notes: "Compartido con Ana\nCuenta corriente · 14/11/2026 · RECIBO ALQUILER · −200,00 €")
    declare(5, "270")

    @old.update!(notes: "Compartido con Ana\nCuenta corriente · 15/11/2026 · RECIBO ALQUILER NOV · −200,00 € · Ref. 2026/1155")
    @recent.update!(notes: "Cuenta corriente · 16/11/2026 · LIBRERIA · −30,00 €", external_id: "bank-1", source: "enable_banking")
    @recent.transaction.update!(posting_status: "posted", extra: { "enable_banking" => { "pending" => false } })
    assert_equal [ "current" ], statuses

    @old.update!(notes: "Compartido con Eva\n#{@old.notes.lines.last}")
    assert_equal [ { field: "notes", before: "Compartido con Ana", after: "Compartido con Eva" } ],
      assess.sole[:changes][:modified].sole[:changes]
    assert_equal [ "affected" ], statuses
  end

  test "a balance that drifts without a change in the certified period is reported apart" do
    recalculate
    @account.update!(reverse_balance_history: true)
    declare(5, "270")
    movement("Groceries", "12", 2.days.ago.to_date)
    recalculate

    row = assess.sole
    assert_equal [ "current", false, "12.0" ], [ row[:status], row[:balanced], row[:balance_difference].to_s("F") ],
      "with the balance anchored today, a later movement shifts past balances"
  end

  test "a shorter consolidation is refused while a longer one is current, and allowed once affected" do
    declare(5, "270")
    assert_raises(Account::Consolidation::AlreadyCovered) { declare(15, "300") }

    @recent.update!(name: "Novels")
    shorter = declare(15, "300")

    assert_equal %w[current superseded], statuses
    assert_equal({ @account.id => shorter.as_of }, Account::Consolidation.certified_dates(@account.id))
  end

  test "deleting the reference compares the previous one with the live ledger again" do
    declare(15, "300")
    second = declare(5, "270")
    second.destroy!
    assert_equal [ "current" ], statuses

    declare(5, "270")
    @old.update!(name: "Rent December")
    @account.consolidations.latest_declared_first.first.destroy!
    assert_equal [ "affected" ], statuses
  end

  test "consolidations of the former model are kept as declared and never certify more than their period" do
    first = legacy(15, "300", from: nil)
    @old.update!(name: "Rent December")
    second = legacy(5, "270", from: 14)
    before = ledger
    stored = -> { @account.consolidations.order(:id).map(&:attributes) }
    records = stored.call

    assert_equal %w[partial superseded], statuses
    assert_empty Account::Consolidation.certified_dates(@account.id)
    assert_equal [ 0, 0, 0 ], assess.first[:changes].values_at(:modified_count, :deleted_count, :added_count)
    assert_equal [ before, records ], [ ledger, stored.call ], "reading them changes nothing"

    declare(5, "270")
    assert_equal %w[current superseded superseded], statuses
    assert_equal [ first, second ].sort_by(&:id).map(&:attributes), stored.call.select { |row| row["id"].in?([ first.id, second.id ]) }
    assert_equal before, ledger
  end

  test "a former consolidation of the whole history is still valid, compared by what it recorded" do
    @old.update!(notes: "x" * 600)
    legacy(5, "270", from: nil)
    assert_equal [ "current" ], statuses

    @old.transaction.update!(shared_expense: true)
    assert_equal [ "current" ], statuses, "it never recorded sharing, so nothing is inferred"
    @old.update!(name: "Rent December")
    assert_equal [ "affected" ], statuses
  end

  private
    def movement(name, amount, date)
      @account.entries.create!(name: name, date: date, amount: amount.to_d, currency: "USD", entryable: Transaction.new)
    end

    def declare(days_ago, balance)
      Account::Consolidation.declare!(account: @account, as_of: days_ago.days.ago.to_date, balance: balance.to_d, created_by: @user, channel: "web")
    end

    # As stored before consolidations covered the whole history.
    def legacy(days_ago, balance, from:)
      as_of, window_start = days_ago.days.ago.to_date, from&.days&.ago&.to_date
      rows = Account::CurationSnapshot.rows(@account, from: window_start, to: as_of)
      @account.consolidations.create!(as_of: as_of, balance: balance, currency: "USD", window_start: window_start, snapshot: rows,
        entries_count: rows.size, created_by: @user, channel: "web").reload
    end

    def assess
      Account::Consolidation.assess(@account, viewer: @user)
    end

    def statuses
      assess.map { |row| row[:status] }
    end

    def ledger
      [ @account.entries.order(:id).map(&:attributes), @account.balances.order(:id).map(&:attributes), @account.reload.balance ]
    end

    def recalculate
      Account::Recalculator.new(@account).recalculate
    end
end
