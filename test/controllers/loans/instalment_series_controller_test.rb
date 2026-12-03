require "test_helper"

class Loans::InstalmentSeriesControllerTest < ActionDispatch::IntegrationTest
  include StructuredLoanTestHelper

  setup do
    @family = families(:dylan_family)
    @owner = users(:family_admin)
    ReferenceRate.delete_all
  end

  test "the loan adopts a series the user may write" do
    travel_to Date.new(2026, 11, 27) do
      loan = build_structured_mortgage(family: @family)
      series = monthly_series_into(loan, from: private_account_of(@owner))
      sign_in @owner

      get new_loan_instalment_series_path(loan.account)
      assert_response :success
      assert_match "Cuota privada", response.body

      post loan_instalment_series_path(loan.account), params: { scheduled_payment_id: series.id }
      assert_redirected_to account_path(loan.account, tab: "rates")
      assert_equal loan, series.reload.loan
    end
  end

  # A member with full control of a shared mortgage must not see or take over
  # a series their partner pays from an account the member cannot write.
  test "a partner's private series is neither offered nor adopted" do
    travel_to Date.new(2026, 11, 27) do
      loan = build_structured_mortgage(family: @family)
      member = users(:family_member)
      loan.account.account_shares.create!(user: member, permission: "full_control", include_in_finances: true)
      series = monthly_series_into(loan, from: private_account_of(@owner))
      sign_in member

      get new_loan_instalment_series_path(loan.account)
      assert_response :success
      assert_no_match "Cuota privada", response.body

      post loan_instalment_series_path(loan.account), params: { scheduled_payment_id: series.id }
      assert_response :not_found
      assert_nil series.reload.loan_id
    end
  end

  private
    def private_account_of(user)
      @family.accounts.create!(name: "Cuenta privada", owner: user, balance: 5_000, currency: "EUR", accountable: Depository.new)
    end

    def monthly_series_into(loan, from:)
      ScheduledPayment.create!(
        family: @family, account: from, target_account: loan.account, payment_type: "transfer",
        title: "Cuota privada", amount: 543.56, currency: "EUR", frequency: "monthly",
        start_date: Date.new(2026, 1, 12), next_run_date: Date.new(2026, 12, 12)
      )
    end
end
