require "test_helper"

# What Relay web, the Android app and the API may change on a movement, and
# what a loan's contract, Agenda or a household contribution keeps closed.
class Transaction::EditPolicyTest < ActiveSupport::TestCase
  include StructuredLoanTestHelper
  include EntriesTestHelper

  setup do
    @family = families(:dylan_family)
    @user = @family.users.find_by(role: "admin")
    @access = Api::Access.new(user: @user, scopes: %w[read_write])
    ReferenceRate.delete_all
  end

  test "an ordinary expense offers its fields and options and can be deleted" do
    account = @family.accounts.create!(name: "Diario", owner: @user, balance: 1_000, currency: "EUR", accountable: Depository.new)
    expense = create_transaction(account: account, amount: 40, currency: "EUR")

    policy = policy_for(expense.transaction)
    assert_nil policy.locked_by
    assert_equal %w[amount category_id date excluded forecast_behavior import_protected merchant_id name notes shared_expense tag_ids],
      policy.editable_fields.sort
    assert policy.deletable?
    assert_nothing_raised { policy.authorize_change!(%w[name amount excluded]) }
  end

  test "a managed portfolio's own operation keeps everything but notes, though it has no lock" do
    portfolio = @family.accounts.create!(name: "Indexa", owner: @user, balance: 1_000, currency: "EUR",
      accountable: Investment.new(subtype: "roboadvisor"))
    valuation = create_transaction(account: portfolio, amount: -25, currency: "EUR", kind: "investment_value_adjustment")

    policy = policy_for(valuation.transaction)
    assert_nil policy.locked_by
    assert_equal [ "notes" ], policy.editable_fields
    assert_not policy.deletable?
    assert_raises(Api::Access::Forbidden) { policy.authorize_change!(%w[amount]) }
    assert_raises(Api::Access::Forbidden) { policy.authorize_change!(%w[date name]) }
    assert_raises(Api::Access::Forbidden) { policy.authorize_destroy! }
    assert_nothing_raised { policy.authorize_change!(%w[notes transaction_id idempotency_key]) }
  end

  test "the mortgage instalment, both legs, keeps everything but notes and tags" do
    travel_to Date.new(2026, 12, 13) do
      loan, payer, occurrence = mortgage_with_instalment
      paying = occurrence.entry.transaction
      received = occurrence.transfer_entry.transaction

      locks = Transaction::EditPolicy.locks_for([ paying, received ])
      assert_equal "loan_contract", locks[paying.id].first
      assert_equal "loan_contract", locks[received.id].first

      [ paying, received ].each do |transaction|
        policy = policy_for(transaction)
        assert_equal %w[notes tag_ids], policy.editable_fields
        assert_not policy.deletable?
        assert_raises(Api::Access::Forbidden) { policy.authorize_change!(%w[name]) }
        assert_raises(Api::Access::Forbidden) { policy.authorize_change!(%w[excluded]) }
        assert_raises(Api::Access::Forbidden) { policy.authorize_destroy! }
        assert_nothing_raised { policy.authorize_change!(%w[notes tag_ids]) }
      end
      assert_raises(Api::Access::Forbidden) { policy_for(paying).authorize_change!(%w[household_user_ids]) }

      # The model holds the paying side too, whatever the path.
      leg = paying.entry
      assert leg.loan_contract_payment_leg?
      assert_not leg.update(name: "Otra cosa")
      assert leg.errors.added?(:base, :loan_contract_closed)
      assert_not leg.reload.update(excluded: true)
      assert leg.reload.update(notes: "Recibo del banco")
      assert_not leg.destroy, "only the loan removes its instalment"
      assert_raises(ActiveRecord::RecordInvalid) { paying.paired_transfer.destroy! }
      assert Transfer.exists?(paying.paired_transfer.id)

      # Agenda (the loan's own series) can still undo it.
      occurrence.reload.retract!
      assert_not Entry.exists?(leg.id)
      assert_equal loan.account, received.entry.account
      assert_equal 0, payer.entries.where(entryable_type: "Transaction").count
    end
  end

  test "posted interest is the contract's: notes and tags only" do
    travel_to Date.new(2026, 11, 27) do
      loan = build_structured_mortgage(family: @family, interest_tracking: true)
      create_valuation(account: loan.account, date: MORTGAGE_START, amount: 157_500, currency: "EUR", kind: "opening_anchor")
      Loan::InterestLedger.new(loan.reload).refresh!
      interest = loan.account.entries.find_by!(source: Loan::InterestLedger::SOURCE).transaction

      policy = policy_for(interest)
      assert_equal "loan_contract", policy.locked_by
      assert_equal %w[notes tag_ids], policy.editable_fields
      assert_not policy.deletable?
      assert_not interest.update(kind: "standard"), "interest stays interest"
    end
  end

  test "a movement Agenda confirmed keeps its name and date, takes an amount correction and is undone from Agenda" do
    account = @family.accounts.create!(name: "Diario", owner: @user, balance: 1_000, currency: "EUR", accountable: Depository.new)
    series = ScheduledPayment.create!(family: @family, account: account, payment_type: "expense", title: "Gimnasio", amount: 30,
      currency: "EUR", frequency: "monthly", start_date: Date.current, next_run_date: Date.current)
    occurrence = series.scheduled_payment_entries.create!(scheduled_date: Date.current)
    occurrence.confirm!
    transaction = occurrence.reload.entry.transaction

    policy = policy_for(transaction)
    assert_equal "scheduled", policy.locked_by
    assert_not_includes policy.editable_fields, "name"
    assert_not_includes policy.editable_fields, "date"
    assert_includes policy.editable_fields, "amount"
    assert_includes policy.editable_fields, "category_id"
    assert_not policy.deletable?
    assert_nothing_raised { policy.authorize_change!(%w[amount nature]) }
    assert_raises(Api::Access::Forbidden) { policy.authorize_change!(%w[date]) }
    assert_raises(Api::Access::Forbidden) { policy.authorize_change!(%w[currency]) }
  end

  test "a transfer Agenda confirmed accepts an amount correction on both legs, nothing else financial" do
    checking = @family.accounts.create!(name: "Diario", owner: @user, balance: 1_000, currency: "EUR", accountable: Depository.new)
    savings = @family.accounts.create!(name: "Ahorro", owner: @user, balance: 0, currency: "EUR", accountable: Depository.new)
    series = ScheduledPayment.create!(family: @family, account: checking, target_account: savings, payment_type: "transfer", title: "Ahorro mensual",
      amount: 100, currency: "EUR", frequency: "monthly", start_date: Date.current, next_run_date: Date.current)
    occurrence = series.scheduled_payment_entries.create!(scheduled_date: Date.current)
    occurrence.confirm!
    transaction = occurrence.reload.entry.transaction

    policy = policy_for(transaction)
    assert_equal "scheduled", policy.locked_by
    assert_nothing_raised { policy.authorize_transfer_change!(%w[transfer_id amount notes]) }
    assert_raises(Api::Access::Forbidden) { policy.authorize_transfer_change!(%w[transfer_id name]) }
    assert_raises(Api::Access::Forbidden) { policy.authorize_transfer_change!(%w[transfer_id status]) }
  end

  test "a household contribution keeps the name Relay gives it, on both legs" do
    household = @family.accounts.create!(name: "Común", owner: @user, balance: 0, currency: "EUR", accountable: Depository.new)
    partner = users(:family_member)
    household.share_with!(partner, permission: "full_control")
    household.household_members.create!(user: @user)
    household.household_members.create!(user: partner)
    own = @family.accounts.create!(name: "Nómina", owner: @user, balance: 2_000, currency: "EUR", accountable: Depository.new)
    transfer = create_transfer(from_account: own, to_account: household, amount: 300, currency: "EUR")
    transfer.update!(status: "confirmed")
    household.household_contributions.find_or_create_by!(inflow_transaction: transfer.inflow_transaction) { |row| row.contributor = @user }

    [ transfer.inflow_transaction, transfer.outflow_transaction ].each do |transaction|
      policy = policy_for(transaction.reload)
      assert_equal "household_contribution", policy.locked_by
      assert_not_includes policy.editable_fields, "name"
      assert_not_includes policy.editable_fields, "category_id"
      assert_includes policy.editable_fields, "notes"
      assert policy.deletable?
      assert_raises(Api::Access::Forbidden) { policy.authorize_change!(%w[name]) }
    end
  end

  private
    def policy_for(transaction)
      Transaction::EditPolicy.new(transaction, access: @access)
    end

    def mortgage_with_instalment
      loan = build_structured_mortgage(family: @family, interest_tracking: true)
      payer = @family.accounts.create!(name: "Bankinter Hipoteca", owner: @user, balance: 5_000, currency: "EUR", accountable: Depository.new)
      series = loan.adopt_instalment_series!(source_account: payer)
      occurrence = series.scheduled_payment_entries.create!(scheduled_date: Date.new(2026, 12, 12))
      occurrence.confirm!
      [ loan, payer, occurrence.reload ]
    end
end
