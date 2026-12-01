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

    personal = @admin.family.accounts.create!(name: "Jakob checking", owner: @member, balance: 500, currency: "USD", accountable: Depository.new)
    last_month = Date.current.prev_month.beginning_of_month
    Transfer::Creator.new(family: @admin.family, source_account_id: @account.id, destination_account_id: personal.id,
      date: last_month, amount: 25).create

    get household_url
    assert_response :success
    assert_select "[aria-label='Contributions and withdrawals by member'] table" do
      assert_select "thead th" do |headers|
        assert_equal [ "Member", "Contributed", "Withdrawals and reimbursements", "Common fund" ], headers.map { |header| header.text.strip }
      end
      assert_select "tbody tr", text: /#{Regexp.escape(@member.display_name)}/ do |rows|
        assert_equal [ "$90.00", "$25.00", "Up to date" ], rows.sole.css("td").map { |cell| cell.text.strip }
      end
      assert_select "tbody td", text: "Up to date", count: 2
    end
    assert_select "[aria-label='Expenses by category'] tbody td", text: "1/3"
    assert_select "[aria-label='Expenses by category'] tbody td", text: "2/3"

    get household_url(month: last_month.iso8601)
    assert_select "[aria-label='Contributions and withdrawals by member'] tbody td", text: "$90.00"
    assert_select "[aria-label='Contributions and withdrawals by member'] tbody td", text: "Up to date", count: 2
    assert_select "[aria-label='Expenses by category']", count: 0

    get reports_url
    assert_response :success
    assert_select "[data-household-account=?]", @account.id do
      assert_select "p", text: "My balance", count: 0
    end

    delete household_contribution_url(contribution)
    assert_not HouseholdContribution.exists?(contribution.id)
  end

  test "only missing common fund contributions prompt a member to pay" do
    third_member = @admin.family.users.create!(email: "third@example.com", password: "Password123!", role: "member", first_name: "Third", last_name: "Member")
    @account.share_with!(third_member, permission: "read_only")
    @account.replace_household_members!([ @admin, @member, third_member ].map { |user| { user_id: user.id } })

    [ @admin, @member ].each do |contributor|
      entry = @account.entries.create!(name: "Common fund", date: Date.current, amount: -200, currency: "USD", entryable: Transaction.new)
      @account.household_contributions.create!(inflow_transaction: entry.transaction, contributor: contributor)
    end
    @account.entries.create!(name: "Electricity", date: Date.current, amount: 38.47, currency: "USD", entryable: Transaction.new)
    personal = @admin.family.accounts.create!(name: "Bob checking", owner: @admin, balance: 500, currency: "USD", accountable: Depository.new)
    reimbursement = Transfer::Creator.new(family: @admin.family, source_account_id: @account.id, destination_account_id: personal.id,
      date: Date.current, amount: 250).create
    reimbursement.outflow_transaction.update!(household_adjustment: true)

    get household_url
    assert_response :success
    assert_select "[aria-label='Contributions and withdrawals by member'] table" do
      assert_select "tbody td", text: "Up to date", count: 2
      assert_select "tbody tr", text: /Third Member/ do |rows|
        assert_equal [ "$0.00", "$0.00", "$200.00 to contribute" ], rows.sole.css("td").map { |cell| cell.text.strip }
      end
      assert_select "tbody tr", text: /#{Regexp.escape(@admin.display_name)}/ do |rows|
        # A reimbursement marked as household adjustment is a compensation, not a withdrawal.
        assert_equal [ "$200.00", "$0.00", "Up to date" ], rows.sole.css("td").map { |cell| cell.text.strip }
      end
    end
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

  test "the dashboard aggregates private member wealth once and excludes mortgages" do
    @admin.family.accounts.where.not(id: @account.id).update_all(exclude_from_reports: true)
    @account.update!(balance: 600)
    @account.replace_household_members!([ { user_id: @admin.id }, { user_id: @member.id } ])
    @account.balances.create!(date: 2.days.ago.to_date, currency: "USD", balance: 450, start_cash_balance: 450)
    @account.balances.create!(date: Date.current, currency: "USD", balance: 600, start_cash_balance: 600)
    @account.entries.create!(name: "Monthly correction", date: Date.current, amount: 10, currency: "USD",
      entryable: Transaction.new(household_adjustment: true))
    savings = @admin.family.accounts.create!(name: "Member savings", owner: @member, balance: 400,
      currency: "USD", accountable: Depository.new)
    personal = @admin.family.accounts.create!(name: "Private personal savings", owner: @admin, balance: 200,
      currency: "USD", accountable: Depository.new)
    [ [ savings, 300 ], [ personal, 100 ] ].each do |account, opening|
      account.balances.create!(date: 2.days.ago.to_date, currency: "USD", balance: opening, start_cash_balance: opening)
      account.balances.create!(date: Date.current, currency: "USD", balance: account.balance, start_cash_balance: account.balance)
    end
    mortgage = @admin.family.accounts.create!(name: "Private mortgage", owner: @admin, balance: 90_000,
      currency: "USD", accountable: Loan.new(subtype: Loan::MORTGAGE_SUBTYPE))
    Transfer::Creator.new(family: @admin.family, source_account_id: @account.id, destination_account_id: mortgage.id,
      date: Date.current, amount: 50).create

    sign_in @member
    assert_not @member.accessible_accounts.exists?(personal.id)
    get household_url
    assert_response :success
    assert_select "[data-testid='household-dashboard']", text: /Monthly correction/
    assert_select "[data-testid='household-dashboard']", text: /Mortgage paid this month/
    assert_select "[data-testid='household-dashboard'] a[href=?]", account_path(mortgage), count: 0
    assert_select "[data-testid='household-dashboard'] a[href=?]", account_path(personal), count: 0
    assert_select "[data-testid='household-dashboard']", text: /Private personal savings/, count: 0
    assert_select "h2", text: "Joint net worth"
    assert_select "[data-testid='household-dashboard']", text: /\$1,200\.00/
    assert_select "[data-controller='time-series-chart']" do |elements|
      data = JSON.parse(elements.sole["data-time-series-chart-data-value"])
      assert_equal [ 850, 1200 ], data.fetch("values").values_at(0, -1).map { |row| row.dig("value", "amount").to_i }
    end

    mortgage.share_with!(@member, permission: "read_only")
    personal.share_with!(@member, permission: "read_only", include_in_finances: false)
    get household_url
    assert_select "h2", text: "Joint net worth"
    assert_select "[data-testid='household-dashboard'] a[href=?]", account_path(mortgage), count: 0
    assert_select "[data-testid='household-dashboard']", text: /\$1,200\.00/
    assert_select "[data-controller='time-series-chart']" do |elements|
      data = JSON.parse(elements.sole["data-time-series-chart-data-value"])
      assert_equal [ 850, 1200 ], data.fetch("values").values_at(0, -1).map { |row| row.dig("value", "amount").to_i }
    end
  end

  test "sharing an account alone does not grant a household dashboard" do
    get account_household_url(@account, setup: true)
    assert_response :success
    assert_select "nav a[href=?]", household_path, count: 0

    get household_url
    assert_response :not_found
  end
end
