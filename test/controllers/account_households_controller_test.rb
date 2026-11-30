require "test_helper"

class AccountHouseholdsControllerTest < ActionDispatch::IntegrationTest
  setup do
    sign_in @admin = users(:family_admin)
    @member = users(:family_member)
    @account = @admin.family.accounts.create!(name: "Household", owner: @admin, balance: 0, currency: "USD", accountable: Depository.new)
    @account.share_with!(@member, permission: "full_control")
  end

  test "the owner turns the account into a household and records a contribution" do
    get account_household_url(@account)
    assert_response :success

    patch account_household_url(@account), params: { household: { members: {
      "0" => { user_id: @admin.id, selected: "1", share_weight: "1" },
      "1" => { user_id: @member.id, selected: "1", share_weight: "2" }
    } } }
    assert_redirected_to account_household_url(@account)
    assert_equal({ @admin.id => 1, @member.id => 2 }, @account.reload.household_weights)

    deposit = @account.entries.create!(name: "Ingreso", date: Date.current, amount: -90, currency: "USD", entryable: Transaction.new)
    @account.entries.create!(name: "Groceries", date: Date.current, amount: 30, currency: "USD", entryable: Transaction.new)
    get account_household_url(@account)
    assert_redirected_to household_url(account_id: @account.id)
    follow_redirect!
    assert_response :success
    assert_select "input[name='household_contribution[inflow_transaction_id]'][value=?]", deposit.entryable_id

    post account_household_contributions_url(@account), params: { household_contribution: {
      inflow_transaction_id: deposit.entryable_id, contributor_id: @member.id, purpose: "common", notes: "November" } }
    contribution = @account.household_contributions.find_by!(inflow_transaction_id: deposit.entryable_id)
    assert_equal "November", contribution.notes

    patch household_contribution_url(contribution), params: { household_contribution: { purpose: "specific", notes: "Special" } }
    assert_equal "specific", contribution.reload.purpose

    get reports_url
    assert_response :success
    assert_select "[data-household-account=?]", @account.id

    delete household_contribution_url(contribution)
    assert_not HouseholdContribution.exists?(contribution.id)
  end

  test "suggested contributions are recorded in one step" do
    @account.replace_household_members!([ { user_id: @admin.id }, { user_id: @member.id } ])
    personal = @admin.family.accounts.create!(name: "Jakob checking", owner: @member, balance: 500, currency: "USD", accountable: Depository.new)
    transfer = Transfer::Creator.new(family: @admin.family, source_account_id: personal.id, destination_account_id: @account.id,
      date: Date.current, amount: 150).create
    HouseholdContribution.find_by!(inflow_transaction_id: transfer.inflow_transaction_id).destroy!
    @account.entries.create!(name: "Loose deposit", date: Date.current, amount: -40, currency: "USD", entryable: Transaction.new)

    get household_url
    assert_response :success
    assert_select "select[name='household_contribution[contributor_id]'] option[selected][value=?]", @member.id

    post record_suggested_account_household_contributions_url(@account)
    assert_redirected_to account_household_url(@account)
    assert_equal [ transfer.inflow_transaction_id ], @account.household_contributions.pluck(:inflow_transaction_id)
  end

  test "a member without full control can read the household but not change it" do
    @account.replace_household_members!([ { user_id: @admin.id }, { user_id: @member.id } ])
    @account.account_shares.find_by!(user: @member).update!(permission: "read_only")
    sign_in @member

    get household_url
    assert_response :success
    assert_select "nav a[href=?][aria-current='page']", household_path, count: 2
    assert_select "a[href=?]", account_household_path(@account, setup: true), count: 0

    patch account_household_url(@account), params: { household: { members: {} } }
    assert @account.reload.household?
  end

  test "the dashboard shows only household balances and accessible linked mortgages" do
    @account.update!(balance: 600, financial_treatment: "outside_finances")
    @account.replace_household_members!([ { user_id: @admin.id }, { user_id: @member.id } ])
    @account.balances.create!(date: 2.days.ago.to_date, currency: "USD", balance: 450, start_cash_balance: 450)
    @account.balances.create!(date: Date.current, currency: "USD", balance: 600, start_cash_balance: 600)
    @account.entries.create!(name: "Monthly correction", date: Date.current, amount: 10, currency: "USD",
      entryable: Transaction.new(household_adjustment: true))
    mortgage = @admin.family.accounts.create!(name: "Private mortgage", owner: @admin, balance: 90_000,
      currency: "USD", accountable: Loan.new(subtype: Loan::MORTGAGE_SUBTYPE))
    Transfer::Creator.new(family: @admin.family, source_account_id: @account.id, destination_account_id: mortgage.id,
      date: Date.current, amount: 50).create

    sign_in @member
    get household_url
    assert_response :success
    assert_select "[data-testid='household-dashboard']", text: /Monthly correction/
    assert_select "[data-testid='household-dashboard']", text: /Mortgage paid this month/
    assert_select "[data-testid='household-dashboard'] a[href=?]", account_path(mortgage), count: 0
    assert_select "[data-controller='time-series-chart']" do |elements|
      data = JSON.parse(elements.sole["data-time-series-chart-data-value"])
      assert_equal [ 450, 600 ], data.fetch("values").values_at(0, -1).map { |row| row.dig("value", "amount").to_i }
    end

    mortgage.share_with!(@member, permission: "read_only")
    get household_url
    assert_select "[data-testid='household-dashboard'] a[href=?]", account_path(mortgage), text: mortgage.name
    assert_select "[data-testid='household-dashboard']", text: /\$600\.00/
  end

  test "sharing an account alone does not grant a household dashboard" do
    get account_household_url(@account, setup: true)
    assert_response :success
    assert_select "nav a[href=?]", household_path, count: 0

    get household_url
    assert_response :not_found
  end
end
