require "test_helper"

class Account::HouseholdTest < ActiveSupport::TestCase
  setup do
    @family = families(:dylan_family)
    @admin = users(:family_admin)
    @member = users(:family_member)
    @account = @family.accounts.create!(name: "Checking Account", owner: @admin, balance: 0, currency: "USD", accountable: Depository.new)
    @account.share_with!(@member, permission: "full_control")
    @account.replace_household_members!([ { user_id: @admin.id }, { user_id: @member.id } ])
    @period = Period.custom(start_date: Date.current.beginning_of_month, end_date: Date.current.end_of_month)
  end

  test "a household needs at least two members who can reach the account" do
    assert @account.household?
    assert @account.household_member?(@member)

    outsider = users(:empty)
    member = @account.household_members.new(user: outsider)
    assert_not member.valid?

    assert_raises(ArgumentError) { @account.replace_household_members!([ { user_id: @admin.id } ]) }
    @account.replace_household_members!([])
    assert_not @account.reload.household?
  end

  test "expenses divide by weight unless the movement names its members" do
    @account.replace_household_members!([ { user_id: @admin.id, share_weight: 2 }, { user_id: @member.id, share_weight: 1 } ])
    groceries = categories(:food_and_drink)
    expense!(90, category: groceries)
    car = expense!(40)
    car.transaction.update!(household_user_ids: [ @admin.id ])

    report = @account.household_report(period: @period)
    assert_equal 130, report.expenses
    assert_equal 100, report.member_for(@admin).share
    assert_equal 30, report.member_for(@member).share
    food = report.categories.find { |row| row.category == groceries }
    assert_equal 60, food.shares[@admin.id]
    assert_equal 30, food.shares[@member.id]
    assert_equal({ @admin.id => Rational(2, 3), @member.id => Rational(1, 3) }, food.proportions)
    assert_equal({ @admin.id => Rational(1, 1) }, report.categories.find { |row| row.category.nil? }.proportions)
  end

  test "a movement can only name household members" do
    entry = expense!(10)
    assert_not entry.transaction.update(household_user_ids: [ users(:empty).id ])
    assert entry.transaction.update(household_user_ids: [ "" ])
    assert_nil entry.transaction.reload.household_user_ids
  end

  test "common fund shortfalls compare contributions in proportion to member weights" do
    @account.replace_household_members!([ { user_id: @admin.id, share_weight: 2 }, { user_id: @member.id } ])
    admin_deposit = expense!(-200.03)
    member_deposit = expense!(-75)
    @account.household_contributions.create!(inflow_transaction: admin_deposit.transaction, contributor: @admin)
    @account.household_contributions.create!(inflow_transaction: member_deposit.transaction, contributor: @member)

    report = @account.household_report(period: @period)
    assert_equal({ @admin.id => 0.to_d, @member.id => 25.01.to_d }, report.common_fund_shortfalls)

    catch_up = expense!(-25.01)
    @account.household_contributions.create!(inflow_transaction: catch_up.transaction, contributor: @member)
    assert_equal({ @admin.id => 0.to_d, @member.id => 0.to_d }, @account.household_report(period: @period).common_fund_shortfalls)
  end

  test "net category shares and member balances reconcile in currency minor units" do
    groceries = categories(:food_and_drink)
    expense!(10.01, category: groceries)
    refund = expense!(-0.02, category: groceries)
    refund.transaction.update!(household_adjustment: true, household_user_ids: [ @member.id ])
    expense!(0.01)
    deposit = expense!(-15.17)
    @account.household_contributions.create!(inflow_transaction: deposit.transaction, contributor: @member)

    report = @account.household_report(period: @period)
    assert_equal 10.to_d, report.expenses
    assert_equal 5.02.to_d, report.member_for(@admin).share
    assert_equal 4.98.to_d, report.member_for(@member).share
    assert_equal 5.17.to_d, report.members.sum(&:balance)
    assert_equal 5.17.to_d, report.net_activity
    assert_equal 0, report.pending_count
    assert_not HouseholdContribution.candidates_for(@account).exists?(refund.id)
    report.categories.each { |row| assert_equal row.amount, row.shares.values.sum }
    assert_nil report.categories.find { |row| row.category == groceries }.proportions
    assert_equal report.expenses, report.members.sum(&:share)
  end

  test "the report uses account currency precision after dated conversion" do
    @account.update!(currency: "JPY")
    ExchangeRate.create!(from_currency: "USD", to_currency: "JPY", date: Date.current, rate: 150.5)
    expense!(1)
    report = @account.household_report(period: @period)

    assert_equal 151, report.expenses
    assert_equal [ 75, 76 ], report.members.map(&:share).sort
    assert_equal "151.0", report.as_json.dig(:totals, :expenses)
  end

  test "fractions of a minor unit reconcile to the rounded net movement" do
    3.times { expense!(0.004) }
    report = @account.household_report(period: @period)

    assert_equal 0.01.to_d, report.expenses
    assert_equal(-0.01.to_d, report.net_activity)
    assert_equal report.expenses, report.members.sum(&:share)
  end

  test "contributions, loan payments, refunds and pending inflows are kept apart" do
    expense!(100)
    @account.entries.create!(name: "Refund", date: Date.current, amount: -20, currency: "USD",
      entryable: Transaction.new(category: categories(:food_and_drink)))
    @account.entries.create!(name: "Unknown deposit", date: Date.current, amount: -15, currency: "USD", entryable: Transaction.new)
    deposit = @account.entries.create!(name: "Cash in", date: Date.current, amount: -70, currency: "USD", entryable: Transaction.new)
    @account.household_contributions.create!(inflow_transaction: deposit.transaction, contributor: @member, notes: "Car")

    @account.entries.create!(name: "Mortgage instalment", date: Date.current, amount: 60, currency: "USD",
      entryable: Transaction.new(kind: "loan_payment"))

    report = @account.household_report(period: @period)
    assert_equal 140, report.expenses, "100 + 60 instalment - 20 refund"
    assert_equal 70, report.contributions_common
    assert_equal 15, report.pending_amount
    assert_equal 1, report.pending_count
    assert_equal 0, report.member_for(@member).balance
    assert_equal(-70, report.member_for(@admin).balance)
  end

  test "a confirmed transfer from a member's own account records and normalizes the contribution" do
    personal = @family.accounts.create!(name: "Jakob checking", owner: @member, balance: 1000, currency: "USD", accountable: Depository.new)
    transfer = Transfer::Creator.new(family: @family, source_account_id: personal.id, destination_account_id: @account.id,
      date: Date.current, amount: 350, category_id: categories(:food_and_drink).id).create

    contribution = @account.household_contributions.find_by!(inflow_transaction: transfer.inflow_transaction)
    assert_equal @member, contribution.contributor
    assert_equal "common", contribution.purpose
    [ transfer.inflow_transaction, transfer.outflow_transaction ].each do |transaction|
      transaction.reload
      assert_equal "Contribution · Checking Account", transaction.entry.name
      assert transaction.household_contribution?
      assert_empty transaction.tags
      assert_nil transaction.category_id
      transaction.update!(category: categories(:food_and_drink))
      assert_nil transaction.reload.category_id
      assert_not Entry.uncategorized_transactions.exists?(transaction.entry.id)
      assert transaction.entry.locked?(:name)
    end
    assert_equal 350, @account.household_report(period: @period).member_for(@member).contributed

    contribution.destroy!
    transfer.update!(notes: "Contribution was removed")
    assert_not transfer.inflow_transaction.reload.household_contribution?
    assert_not transfer.outflow_transaction.reload.household_contribution?
    assert_equal 1, HouseholdContribution.candidates_for(@account).where(entryable_id: transfer.inflow_transaction_id).count
    assert_equal @member, HouseholdContribution.suggested_contributor(transfer.inflow_transaction.entry)
  end

  test "a payment from an outside-finances household account to a loan is a shared expense" do
    @account.update!(financial_treatment: "outside_finances")
    loan = accounts(:loan)
    personal = @family.accounts.create!(name: "Personal Checking", owner: @admin, balance: 0, currency: "USD", accountable: Depository.new)
    payment = Transfer::Creator.new(family: @family, source_account_id: @account.id, destination_account_id: loan.id,
      date: Date.current, amount: 540).create
    Transfer::Creator.new(family: @family, source_account_id: @account.id, destination_account_id: personal.id,
      date: Date.current, amount: 60).create

    assert_equal "transfer_from_excluded", payment.outflow_transaction.reload.kind
    report = @account.household_report(period: @period)
    assert_equal 540, report.expenses
    assert_equal 60, report.withdrawals
    assert_equal 270, report.member_for(@admin).share
    assert_equal 270, report.member_for(@member).share
    assert_equal 60, report.member_for(@admin).withdrawn
    assert_equal 0, report.member_for(@member).withdrawn
  end

  test "a pending transfer match is left for review" do
    personal = @family.accounts.create!(name: "Jakob checking", owner: @member, balance: 100, currency: "USD", accountable: Depository.new)
    outflow = personal.entries.create!(name: "Out", date: Date.current, amount: 10, currency: "USD", entryable: Transaction.new)
    inflow = @account.entries.create!(name: "In", date: Date.current, amount: -10, currency: "USD", entryable: Transaction.new)
    transfer = Transfer.create!(outflow_transaction: outflow.transaction, inflow_transaction: inflow.transaction, status: "pending")
    assert_not HouseholdContribution.exists?(inflow_transaction_id: inflow.entryable_id)
    assert_nil HouseholdContribution.suggested_contributor(inflow)
    assert_empty HouseholdContribution.record_suggested!(@account, period: @period)
    assert_equal 10, @account.household_report(period: @period).pending_amount

    transfer.confirm!
    assert_equal 10, @account.household_report(period: @period).contributions
    assert_equal 0, @account.household_report(period: @period).pending_count
  end

  test "transfers between household accounts do not personally credit or debit their owners" do
    other = @family.accounts.create!(name: "Other household", owner: @member, balance: 0, currency: "USD", accountable: Depository.new)
    other.share_with!(@admin, permission: "full_control")
    other.replace_household_members!([ { user_id: @admin.id }, { user_id: @member.id } ])
    transfer = Transfer::Creator.new(family: @family, source_account_id: @account.id, destination_account_id: other.id,
      date: Date.current, amount: 10).create

    assert_not transfer.inflow_transaction.reload.household_contribution?
    source_report = @account.household_report(period: @period)
    assert_equal 0, source_report.withdrawals
    assert_equal 10, source_report.other_outflows
    assert_equal(-10, source_report.net_activity)
    assert_equal 10, other.household_report(period: @period).pending_amount

    deposit = expense!(-5)
    contribution = @account.household_contributions.build(inflow_transaction: deposit.transaction, contributor: @admin,
      purpose: "specific", funded_transaction: transfer.outflow_transaction)
    assert_not contribution.valid?
    assert contribution.errors[:funded_transaction].present?
  end

  test "an assigned expense keeps its household context when split" do
    entry = expense!(10)
    entry.transaction.update!(household_adjustment: true, household_user_ids: [ @member.id ])
    children = entry.split!([ { name: "First", amount: 4 }, { name: "Second", amount: 6 } ])

    assert children.all? { |child| child.transaction.household_adjustment? }
    assert_equal 10, @account.household_report(period: @period).member_for(@member).share
    assert_raises(ArgumentError) { @account.replace_household_members!([]) }
    assert @account.reload.household?
  end

  test "replacing a split cannot silently delete a recorded contribution" do
    entry = expense!(-10)
    child, = entry.split!([ { name: "Deposit", amount: -4 }, { name: "Other", amount: -6 } ])
    contribution = @account.household_contributions.create!(inflow_transaction: child.transaction, contributor: @member)

    assert_raises(ActiveRecord::RecordInvalid) { entry.unsplit! }
    assert_equal 4, @account.household_report(period: @period).contributions
    contribution.destroy!
    entry.unsplit!
    assert_not entry.reload.split_parent?
  end

  test "specific contributions may name an expense of the same account" do
    expense = expense!(2000)
    deposit = @account.entries.create!(name: "BYD", date: Date.current, amount: -1000, currency: "USD", entryable: Transaction.new)
    contribution = @account.household_contributions.create!(inflow_transaction: deposit.transaction, contributor: @admin,
      purpose: "specific", funded_transaction: expense.transaction)
    assert_equal expense.transaction, contribution.funded_transaction
    assert_equal 1000, @account.household_report(period: @period).contributions_specific

    contribution.update!(purpose: "common")
    assert_nil contribution.reload.funded_transaction
  end

  private
    def expense!(amount, category: nil)
      @account.entries.create!(name: "Household expense", date: Date.current, amount: amount, currency: "USD",
        entryable: Transaction.new(category: category))
    end
end
