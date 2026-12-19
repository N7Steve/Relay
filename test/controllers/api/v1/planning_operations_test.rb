# frozen_string_literal: true

require "test_helper"

class Api::V1::PlanningOperationsTest < ActionDispatch::IntegrationTest
  include StructuredLoanTestHelper

  setup do
    @user = users(:family_admin)
    @user.update!(preferences: @user.preferences.merge("preview_features_enabled" => true))
    @key = ApiKey.create!(user: @user, name: "Planning", scopes: %w[read_write], source: "web", display_key: "planning_#{SecureRandom.hex(12)}")
    @account = accounts(:depository)
  end

  test "budget bootstrap allocation movement rollover and replay use one chain" do
    invoke("create_budget", month: Date.current.iso8601, idempotency_key: "budget")
    assert_response :success, response.body
    id = response.parsed_body.fetch("id")
    invoke("update_budget", budget_id: id, budgeted_spending: "1000", expected_income: "2000", idempotency_key: "init-budget")
    assert_response :success, response.body
    invoke("list_budget_allocations", budget_id: id, per_page: 100)
    assert_response :success, response.body
    allocation = Budget.find(id).budget_categories.find { |item| item.category.parent_id.nil? }
    invoke("update_budget_allocation", budget_id: id, budget_category_id: allocation.id, amount: "200", rollover_enabled: true, idempotency_key: "allocation")
    assert_response :success, response.body
    invoke("update_budget_allocation", budget_id: id, budget_category_id: allocation.id, amount: "200", rollover_enabled: true, idempotency_key: "allocation")
    assert_response :success
    assert_equal 200.to_d, allocation.reload.budgeted_spending
    invoke("recompute_budget_rollover", budget_id: id, idempotency_key: "rollover")
    assert_response :success
    invoke("list_budgets", per_page: 1)
    assert_response :success
    invoke("get_budget", budget_id: id)
    assert_response :success
  end

  test "read only budget share grants totals but never allocation writes or another chain" do
    owner = users(:family_member)
    budget = @user.family.budgets.create!(user: owner, start_date: 2.months.ago.to_date.beginning_of_month, end_date: 2.months.ago.to_date.end_of_month, currency: "USD")
    invoke("get_budget", budget_id: budget.id)
    assert_response :not_found
    BudgetShare.create!(owner: owner, viewer: @user, permission: "read_only")
    invoke("get_budget", budget_id: budget.id)
    assert_response :success, response.body
    invoke("update_budget", budget_id: budget.id, expected_income: "900", idempotency_key: "denied-budget")
    assert_response :forbidden
  end

  test "budget copies stay in owner chain and moves preserve total allocation" do
    source = budgets(:one)
    source.sync_budget_categories
    source.budget_categories.each { |row| row.update!(budgeted_spending: 0) }
    roots = source.budget_categories.select { |row| row.category.parent_id.nil? }.take(2)
    roots.first.update!(budgeted_spending: 200)
    invoke("move_budget_funds", budget_id: source.id, from_id: roots.first.id, to_id: roots.last.id, amount: "50", idempotency_key: "move")
    assert_response :success, response.body
    assert_equal 150.to_d, roots.first.reload.budgeted_spending
    assert_equal 50.to_d, roots.last.reload.budgeted_spending
    invoke("create_budget", month: (Date.current >> 1).iso8601, household: true, idempotency_key: "next-month")
    assert_response :success
    target_id = response.parsed_body.fetch("id")
    invoke("copy_budget", budget_id: target_id, source_budget_id: source.id, idempotency_key: "copy")
    assert_response :success, response.body
    assert_equal source.budgeted_spending, Budget.find(target_id).budgeted_spending
    invoke("delete_budget", budget_id: target_id, idempotency_key: "delete-budget")
    assert_response :success
    assert Budget.exists?(source.id)
  end

  test "pledge matching uses native date amount direction and single claim policy" do
    goal = goals(:vacation_italy)
    selected = accounts(:connected)
    pledge = goal.goal_pledges.create!(account: selected, amount: "77", currency: "USD", kind: "transfer")
    entry = selected.entries.create!(name: "Pledged deposit", amount: "-77", currency: "USD", date: Date.current, entryable: Transaction.new)
    args = { goal_id: goal.id, pledge_id: pledge.id, transaction_id: entry.entryable_id, idempotency_key: "reconcile" }
    invoke("reconcile_goal_pledge", args)
    assert_response :success, response.body
    invoke("reconcile_goal_pledge", args)
    assert_response :success
    assert_equal "matched", pledge.reload.status
    assert_equal pledge.id, entry.transaction.reload.extra.dig("goal", "pledge_id")
    expired = goal.goal_pledges.create!(account: @account, amount: "88", currency: "USD", kind: "manual_save", expires_at: 1.day.ago)
    invoke("expire_goal_pledge", goal_id: goal.id, pledge_id: expired.id, idempotency_key: "expire")
    assert_response :success
    assert_equal "expired", expired.reload.status
  end

  test "Agenda create confirm reject restore retract skip and deletion preserve native effects" do
    args = schedule_args.merge(shared_expense: true, idempotency_key: "schedule")
    invoke("create_scheduled_payment", args)
    assert_response :success, response.body
    id = response.parsed_body.fetch("id")
    assert_equal true, response.parsed_body.fetch("shared_expense")
    invoke("create_scheduled_payment", args)
    assert_response :success
    assert_equal id, response.parsed_body.fetch("id")
    confirm = { scheduled_payment_id: id, scheduled_date: Date.current.iso8601, idempotency_key: "confirm" }
    assert_difference "Entry.count", 1 do
      invoke("confirm_scheduled_date", confirm)
      assert_response :success, response.body
      @occurrence_id = response.parsed_body.fetch("id")
      assert_predicate ScheduledPaymentEntry.find(@occurrence_id).entry.transaction, :shared_expense?
      assert_equal ScheduledPaymentEntry.find(@occurrence_id).entry.entryable_id, response.parsed_body.fetch("transaction_id"),
        "the confirmation names the movement it created, so a proposal can annotate it"
      invoke("confirm_scheduled_date", confirm)
      assert_response :success
    end
    assert_difference "Entry.count", -1 do
      invoke("retract_scheduled_entry", scheduled_payment_id: id, occurrence_id: @occurrence_id, idempotency_key: "retract")
      assert_response :success, response.body
    end
    invoke("restore_scheduled_entry", scheduled_payment_id: id, occurrence_id: @occurrence_id, idempotency_key: "restore")
    assert_response :success
    assert_equal "confirmed", response.parsed_body.fetch("status")
    invoke("get_agenda", month: Date.current.beginning_of_month.iso8601)
    assert_response :success
    invoke("update_scheduled_payment", scheduled_payment_id: id, title: "Renamed schedule", shared_expense: false, idempotency_key: "update-schedule")
    assert_response :success, response.body
    invoke("skip_scheduled_date", scheduled_payment_id: id, scheduled_date: 1.month.from_now.to_date.iso8601, idempotency_key: "skip")
    assert_response :success, response.body
    invoke("set_scheduled_payment_status", scheduled_payment_id: id, status: "paused", idempotency_key: "pause-schedule")
    assert_response :success
    invoke("get_scheduled_payment", scheduled_payment_id: id)
    assert_response :success
    assert_equal false, response.parsed_body.fetch("shared_expense")
    invoke("list_scheduled_payments", {})
    assert_response :success
    invoke("delete_scheduled_payment", scheduled_payment_id: id, idempotency_key: "delete-schedule")
    assert_response :success, response.body
  end

  test "Agenda pending occurrences reject skip restore future and bounded generation" do
    payment = @user.family.scheduled_payments.create!(schedule_args.except(:idempotency_key).merge(next_run_date: Date.current))
    invoke("run_scheduled_payments", scheduled_payment_id: payment.id, idempotency_key: "run")
    assert_response :success, response.body
    occurrence = payment.scheduled_payment_entries.first
    invoke("reject_scheduled_entry", scheduled_payment_id: payment.id, occurrence_id: occurrence.id, reason: "Not paid", idempotency_key: "reject")
    assert_response :success
    assert_equal "rejected", occurrence.reload.status
    invoke("confirm_scheduled_entry", scheduled_payment_id: payment.id, occurrence_id: occurrence.id, amount: "45", idempotency_key: "confirm-rejected")
    assert_response :success
    assert_equal "confirmed", occurrence.reload.status
    future = payment.scheduled_payment_entries.create!(scheduled_date: Date.current + 2.months, status: "pending")
    invoke("revert_future_scheduled_entry", scheduled_payment_id: payment.id, occurrence_id: future.id, idempotency_key: "revert-future")
    assert_response :success
    refute ScheduledPaymentEntry.exists?(future.id)
    other = payment.scheduled_payment_entries.create!(scheduled_date: Date.current + 3.months, status: "pending")
    invoke("purge_pending_scheduled_entry", scheduled_payment_id: payment.id, occurrence_id: other.id, idempotency_key: "purge-pending")
    assert_response :success
  end

  test "Agenda creates, confirms and retracts a native household contribution" do
    household = household_account
    args = schedule_args.merge(payment_type: "household_contribution", target_account_id: household.id, idempotency_key: "household-schedule")
    invoke("create_scheduled_payment", args)
    assert_response :success, response.body
    assert_equal "household_contribution", response.parsed_body.fetch("payment_type")
    id = response.parsed_body.fetch("id")
    confirm = { scheduled_payment_id: id, scheduled_date: Date.current.iso8601, amount: "53.27", idempotency_key: "confirm-household" }

    occurrence = nil
    assert_difference({ "Entry.count" => 2, "Transfer.count" => 1, "HouseholdContribution.count" => 1 }) do
      invoke("confirm_scheduled_date", confirm)
      assert_response :success, response.body
      occurrence = ScheduledPaymentEntry.find(response.parsed_body.fetch("id"))
      invoke("confirm_scheduled_date", confirm.merge(idempotency_key: "confirm-household-again"))
      assert_response :success, response.body
    end
    contribution = household.household_contributions.sole
    assert_equal @user, contribution.contributor
    assert_equal "common", contribution.purpose
    assert_equal [ @account.id, household.id ], [ occurrence.entry.account_id, occurrence.transfer_entry.account_id ]
    assert_equal [ BigDecimal("53.27"), BigDecimal("-53.27") ], [ occurrence.entry.amount, occurrence.transfer_entry.amount ]
    assert_equal [ contribution.normalized_name ] * 2, [ occurrence.entry.name, occurrence.transfer_entry.name ]
    assert_equal occurrence.transfer_entry.transaction, contribution.inflow_transaction
    assert_predicate contribution.transfer, :confirmed?

    assert_difference({ "Entry.count" => -2, "Transfer.count" => -1, "HouseholdContribution.count" => -1 }) do
      invoke("retract_scheduled_entry", scheduled_payment_id: id, occurrence_id: occurrence.id, idempotency_key: "retract-household")
      assert_response :success, response.body
    end
    assert_equal [ "skipped", nil, nil ], occurrence.reload.values_at(:status, :entry_id, :transfer_entry_id)

    invoke("restore_scheduled_entry", scheduled_payment_id: id, occurrence_id: occurrence.id, idempotency_key: "restore-household")
    assert_response :success, response.body
    assert_equal occurrence.reload.transfer_entry.transaction, household.household_contributions.sole.inflow_transaction
  end

  test "Agenda reclassifies a legacy contribution series in place without touching its finances" do
    household = household_account
    payment = @user.family.scheduled_payments.create!(schedule_args.merge(
      payment_type: "transfer", target_account_id: household.id, amount: "450.53", tags: [ tags(:one) ]
    ))
    occurrence = payment.confirm_on!(Date.current)
    payment_before = payment.reload.attributes.except("payment_type", "updated_at")
    balances_before = [ @account, household ].map { |account| [ account.reload.balance, account.balances.order(:id).map(&:attributes) ] }
    history_before = payment.scheduled_payment_entries.order(:id).map(&:attributes)
    entries = [ occurrence.entry.reload, occurrence.transfer_entry.reload ]
    transactions = entries.map(&:transaction)
    contribution = household.household_contributions.sole
    history_records = [ *entries, *transactions, contribution.transfer, contribution ]
    attributes_before = history_records.map(&:attributes)

    invoke("update_scheduled_payment", scheduled_payment_id: payment.id, payment_type: "household_contribution",
      tag_ids: payment.visible_tag_ids(@user), idempotency_key: "adopt-household")
    assert_response :success, response.body
    assert_equal "household_contribution", payment.reload.payment_type
    assert_equal payment_before, payment.attributes.except("payment_type", "updated_at")
    assert_equal history_before, payment.scheduled_payment_entries.order(:id).map(&:attributes)
    assert_equal attributes_before, history_records.map { |record| record.reload.attributes }
    assert_equal balances_before, [ @account, household ].map { |account| [ account.reload.balance, account.balances.order(:id).map(&:attributes) ] }

    invoke("list_scheduled_payments", per_page: 100)
    assert_response :success
    saved = response.parsed_body.fetch("data").find { |row| row.fetch("id") == payment.id }
    assert_equal "household_contribution", saved.fetch("payment_type")
  end

  test "Agenda requires an eligible contribution route and a matching historical source" do
    attrs = schedule_args.merge(payment_type: "household_contribution")
    assert_no_difference "ScheduledPayment.count" do
      invoke("create_scheduled_payment", attrs.merge(target_account_id: accounts(:credit_card).id, idempotency_key: "non-household-target"))
      assert_response :unprocessable_entity

      household = household_account
      other = accounts(:connected)
      non_member = @user.family.users.create!(email: "nonmember@example.com", password: "Password123!", role: "member", first_name: "Another", last_name: "Member")
      other.update!(owner: non_member)
      other.account_shares.find_or_initialize_by(user: @user).update!(permission: "full_control")
      invoke("create_scheduled_payment", attrs.merge(account_id: other.id, target_account_id: household.id, idempotency_key: "non-member-source"))
      assert_response :unprocessable_entity

      source = @account.entries.create!(name: "Other expense", amount: "50", currency: "USD", date: Date.current, entryable: Transaction.new)
      invoke("create_scheduled_payment", attrs.merge(target_account_id: household.id, from_transaction_id: source.entryable_id, idempotency_key: "unrelated-history"))
      assert_response :unprocessable_entity
    end
  end

  test "Agenda links both historical legs when a contribution series starts from the inflow" do
    household = household_account
    transfer = Transfer::Creator.new(family: @user.family, source_account_id: @account.id, destination_account_id: household.id,
      date: Date.current, amount: 50).create

    assert_no_difference [ "Entry.count", "Transfer.count", "HouseholdContribution.count" ] do
      invoke("create_scheduled_payment", schedule_args.merge(payment_type: "household_contribution", target_account_id: household.id,
        from_transaction_id: transfer.inflow_transaction_id, idempotency_key: "link-household-history"))
      assert_response :success, response.body
    end
    occurrence = ScheduledPayment.find(response.parsed_body.fetch("id")).scheduled_payment_entries.sole
    assert_predicate occurrence, :confirmed?
    assert_equal transfer.outflow_transaction.entry, occurrence.entry
    assert_equal transfer.inflow_transaction.entry, occurrence.transfer_entry
  end

  test "Agenda exposes writability older pending annual totals and estimated occurrences" do
    payment = @user.family.scheduled_payments.create!(schedule_args.except(:idempotency_key)
      .merge(amount_estimated: true, start_date: Date.current.beginning_of_month - 2.months, next_run_date: Date.current))
    payment.scheduled_payment_entries.create!(scheduled_date: payment.start_date, status: "pending")

    invoke("get_agenda", month: Date.current.beginning_of_month.iso8601, per_page: 100)
    assert_response :success, response.body
    body = response.parsed_body
    assert_equal 1, body.dig("older_pending", "count")
    assert_equal payment.start_date.iso8601, body.dig("older_pending", "first_date")
    assert body.fetch("recurring_annual_expenses").any? { |money| money["currency"] == "USD" && money["amount"].to_d == 600 }
    row = body.fetch("data").find { |item| item["scheduled_payment_id"] == payment.id }
    assert row.fetch("amount_estimated")
    assert_equal row.fetch("scheduled_date") < Date.current.iso8601, row.fetch("overdue")

    invoke("get_scheduled_payment", scheduled_payment_id: payment.id)
    assert_response :success
    assert response.parsed_body.fetch("writable")
    assert_equal false, response.parsed_body.fetch("loan_managed")
    assert_nil response.parsed_body.fetch("loan_account_id")
  end

  test "a loan's instalment series is listed read only and refuses edits" do
    travel_to Date.new(2026, 11, 27) do
      loan = build_structured_mortgage(family: @user.family, interest_tracking: true)
      series = loan.adopt_instalment_series!(source_account: @user.family.accounts.create!(
        name: "Cuenta hipoteca", balance: 5_000, currency: "EUR", owner: @user, accountable: Depository.new))

      invoke("list_scheduled_payments", per_page: 100)
      assert_response :success, response.body
      row = response.parsed_body.fetch("data").find { |item| item["id"] == series.id }
      assert row.fetch("loan_managed")
      assert_equal loan.account.id, row.fetch("loan_account_id")

      invoke("update_scheduled_payment", scheduled_payment_id: series.id, title: "Otra", idempotency_key: "loan-update")
      assert_response :unprocessable_entity
      invoke("set_scheduled_payment_status", scheduled_payment_id: series.id, status: "paused", idempotency_key: "loan-pause")
      assert_response :unprocessable_entity
      invoke("delete_scheduled_payment", scheduled_payment_id: series.id, idempotency_key: "loan-delete")
      assert_response :unprocessable_entity
      assert ScheduledPayment.exists?(series.id)
    end
  end

  test "schedules enforce permissions for both current and historical accounts" do
    other = accounts(:credit_card)
    other.update!(owner: users(:family_member))
    AccountShare.where(account: other, user: @user).delete_all
    invoke("create_scheduled_payment", schedule_args.merge(payment_type: "transfer", target_account_id: other.id, idempotency_key: "denied-transfer"))
    assert_response :not_found
    invoke("create_scheduled_payment", schedule_args.merge(start_date: "2026-02-30", idempotency_key: "bad-date"))
    assert_response :unprocessable_entity
    invoke("create_scheduled_payment", schedule_args.merge(idempotency_key: "valid-date"))
    assert_response :success
    id = response.parsed_body.fetch("id")
    invoke("confirm_scheduled_date", scheduled_payment_id: id, scheduled_date: (Date.current - 1).iso8601, idempotency_key: "outside-schedule")
    assert_response :unprocessable_entity
  end

  test "Goals gate all operations and prevent private linked account disclosure" do
    @user.update!(preferences: @user.preferences.merge("preview_features_enabled" => false))
    invoke("list_goals", {})
    assert_response :forbidden
    @user.update!(preferences: @user.preferences.merge("preview_features_enabled" => true))
    private_account = accounts(:connected)
    private_account.update!(owner: users(:family_member))
    AccountShare.where(account: private_account, user: @user).delete_all
    goal = goals(:vacation_italy)
    goal.goal_accounts.find_or_create_by!(account: private_account) { |link| link.allocated_amount = 20 }
    invoke("get_goal", goal_id: goal.id)
    assert_response :not_found
  end

  test "goal creation update consumption transitions pledges expiry and deletion" do
    args = { name: "API goal", target_amount: "1000", accounts: [ { account_id: @account.id, allocated_amount: "1000" } ], idempotency_key: "goal" }
    invoke("create_goal", args)
    assert_response :success, response.body
    id = response.parsed_body.fetch("id")
    invoke("create_goal", args)
    assert_response :success
    assert_equal id, response.parsed_body.fetch("id")
    invoke("update_goal", goal_id: id, name: "Edited goal", idempotency_key: "edit-goal")
    assert_response :success
    invoke("record_goal_consumption", goal_id: id, account_id: @account.id, amount: "100", idempotency_key: "consume")
    assert_response :success, response.body
    assert_equal "100.0", response.parsed_body.fetch("consumed_amount")
    %w[pause resume complete reopen archive unarchive].each do |event|
      invoke("transition_goal", goal_id: id, event: event, idempotency_key: event)
      assert_response :success, response.body
    end
    # The native model forbids two open pledges on one account/goal.
    invoke("create_goal_pledge", goal_id: id, account_id: @account.id, amount: "30", idempotency_key: "pledge")
    assert_response :success, response.body
    pledge_id = response.parsed_body.fetch("id")
    assert_equal "manual_save", response.parsed_body.fetch("kind")
    invoke("renew_goal_pledge", goal_id: id, pledge_id: pledge_id, idempotency_key: "renew")
    assert_response :success
    invoke("expire_goal_pledge", goal_id: id, pledge_id: pledge_id, idempotency_key: "early-expire")
    assert_response :unprocessable_entity
    invoke("cancel_goal_pledge", goal_id: id, pledge_id: pledge_id, idempotency_key: "cancel")
    assert_response :success
    invoke("list_goal_pledges", goal_id: id)
    assert_response :success
    invoke("get_goal", goal_id: id)
    assert_response :success
    invoke("list_goals", per_page: 1)
    assert_response :success
    invoke("delete_goal", goal_id: id, idempotency_key: "delete-goal")
    assert_response :success
    assert Account.exists?(@account.id)
  end

  private
    def household_account
      household = @user.family.accounts.create!(name: "Household", balance: 0, currency: "USD", owner: @user, accountable: Depository.new)
      member = users(:family_member)
      household.share_with!(member, permission: "full_control")
      household.replace_household_members!([ { user_id: @user.id }, { user_id: member.id } ])
      household
    end

    def schedule_args
      { title: "API rent", amount: "50", currency: "USD", frequency: "monthly", start_date: Date.current.iso8601,
        account_id: @account.id, payment_type: "expense", auto_confirm: false }
    end

    def invoke(name, args)
      post "/api/v1/actions/#{name}", params: { arguments: args }, headers: { "X-Api-Key" => @key.display_key }, as: :json
    end
end
