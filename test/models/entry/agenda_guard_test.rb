require "test_helper"

# A movement confirmed from Agenda keeps its name and date, whatever path the
# change comes from; only its amount can be corrected.
class Entry::AgendaGuardTest < ActiveSupport::TestCase
  include StructuredLoanTestHelper
  include EntriesTestHelper

  setup do
    @family = families(:dylan_family)
    @admin = users(:family_admin)
    @member = users(:family_member)
    @account = @family.accounts.create!(name: "Diario", owner: @admin, balance: 1_000, currency: "USD", accountable: Depository.new)
    @entry = confirmed_expense(@account, name: "Gimnasio", amount: 40)
  end

  test "name, date and currency are closed; amount, notes, category and exclusion stay open" do
    { name: "Otro", date: Date.current - 3, currency: "EUR" }.each do |field, value|
      assert_not @entry.reload.update(field => value), "#{field} must be closed"
      assert @entry.errors.added?(:base, :scheduled_payment_locked)
    end

    assert @entry.reload.update(notes: "Mensual", excluded: true)
    assert @entry.transaction.update(category: categories(:food_and_drink))
  end

  test "its amount is that occurrence's exception: the series keeps its own" do
    occurrence = @entry.scheduled_payment_entry
    series = occurrence.scheduled_payment

    assert @entry.update(amount: 55)

    assert_equal BigDecimal("55"), @entry.reload.amount
    assert_equal BigDecimal("40"), series.reload.amount
    series.sync_confirmed_entries!
    assert_equal [ "Gimnasio", BigDecimal("55") ], [ @entry.reload.name, @entry.amount ]
  end

  test "ordinary movements stay open" do
    assert create_transaction(account: @account, name: "Pan", amount: 3).update(name: "Panadería", amount: 4)
  end

  test "rules never rename it, even re-applied over locked attributes" do
    free = create_transaction(account: @account, name: "Gimnasio suelto", amount: 12)
    rule = @family.rules.create!(resource_type: "transaction", effective_date: 1.year.ago.to_date,
      conditions: [ Rule::Condition.new(condition_type: "transaction_name", operator: "like", value: "Gimnasio") ],
      actions: [ Rule::Action.new(action_type: "set_transaction_name", value: "Gym") ])

    rule.apply(ignore_attribute_locks: true)

    assert_equal "Gimnasio", @entry.reload.name
    assert_equal "Gym", free.reload.name
  end

  test "a bank movement links to it without changing it, now and on later syncs" do
    adapter = Account::ProviderImportAdapter.new(@account)

    assert_no_difference -> { @account.entries.count } do
      import(adapter, name: "RECIBO GYM SL 0001")
    end
    assert_equal "bank-1", @entry.reload.external_id
    assert_equal [ "Gimnasio", BigDecimal("40") ], [ @entry.name, @entry.amount ]
    assert_equal "scheduled", adapter.skipped_entries.last[:reason]

    import(Account::ProviderImportAdapter.new(@account), name: "RECIBO", amount: 41, date: Date.current - 1)
    assert_equal [ "Gimnasio", BigDecimal("40"), Date.current ], [ @entry.reload.name, @entry.amount, @entry.date ]
  end

  test "a bank movement matching a mortgage instalment does not fail the sync" do
    travel_to Date.new(2026, 12, 13) do
      loan = build_structured_mortgage(family: @family, interest_tracking: true)
      payer = @family.accounts.create!(name: "Cuenta hipoteca", owner: @admin, balance: 5_000, currency: "EUR", accountable: Depository.new)
      series = loan.adopt_instalment_series!(source_account: payer)
      occurrence = series.scheduled_payment_entries.create!(scheduled_date: Date.new(2026, 12, 12))
      occurrence.confirm!
      leg = occurrence.reload.entry

      assert_no_difference -> { Entry.count } do
        import(Account::ProviderImportAdapter.new(payer), name: "PRESTAMO 0049", amount: leg.amount, date: leg.date, currency: "EUR")
      end
      assert_equal [ "bank-1", series.title ], [ leg.reload.external_id, leg.name ]

      # What the bank reports on the loan's own account is left out.
      loan_adapter = Account::ProviderImportAdapter.new(loan.account)
      assert_no_difference -> { Entry.count } do
        assert_not_nil import(loan_adapter, name: "AMORTIZACION", amount: -300, date: leg.date, currency: "EUR")
      end
      assert_equal "loan_contract", loan_adapter.skipped_entries.last[:reason]
    end
  end

  test "editing a series keeps the name Relay gives a household contribution" do
    household = @family.accounts.create!(name: "Hogar", owner: @admin, balance: 0, currency: "USD", accountable: Depository.new)
    household.share_with!(@member, permission: "full_control")
    household.replace_household_members!([ { user_id: @admin.id }, { user_id: @member.id } ])
    series = ScheduledPayment.create!(family: @family, account: @account, target_account: household, payment_type: "transfer",
      title: "Aportación mensual", amount: 300, currency: "USD", frequency: "monthly", start_date: Date.current, next_run_date: Date.current)
    occurrence = series.scheduled_payment_entries.create!(scheduled_date: Date.current)
    occurrence.confirm!
    contribution = household.household_contributions.sole

    series.update!(title: "Hogar mensual")
    series.sync_confirmed_entries!
    assert_equal [ "Contribution · Bob" ] * 2, contribution.reload.legs.map { |leg| leg.entry.reload.name }

    contribution.update!(contributor: @member)
    assert_equal [ "Contribution · Jakob" ] * 2, contribution.reload.legs.map { |leg| leg.entry.reload.name }
  end

  private
    def confirmed_expense(account, name:, amount:)
      series = ScheduledPayment.create!(family: @family, account: account, payment_type: "expense", title: name, amount: amount,
        currency: account.currency, frequency: "monthly", start_date: Date.current, next_run_date: Date.current)
      occurrence = series.scheduled_payment_entries.create!(scheduled_date: Date.current)
      occurrence.confirm!
      occurrence.reload.entry
    end

    def import(adapter, name:, amount: 40, date: Date.current, currency: "USD")
      adapter.import_transaction(external_id: "bank-1", source: "enable_banking", amount: amount, currency: currency, date: date, name: name)
    end
end
