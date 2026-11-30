# frozen_string_literal: true

require "test_helper"

class Api::V1::Loans::PrepaymentsControllerTest < ActionDispatch::IntegrationTest
  include StructuredLoanTestHelper
  include EntriesTestHelper

  setup do
    @user = users(:family_admin)
    @family = families(:dylan_family)
    ReferenceRate.delete_all
    @user.api_keys.active.destroy_all
    @key = ApiKey.create!(user: @user, name: "Loan Write Key", scopes: [ "read_write" ], source: "web",
                          display_key: "loan_write_#{SecureRandom.hex(8)}")
  end

  test "a prepayment on a managed loan is recorded with its transfer and removed with it" do
    travel_to Date.new(2026, 11, 27) do
      loan = build_structured_mortgage(family: @family, interest_tracking: true)
      create_valuation(account: loan.account, date: MORTGAGE_START, amount: 157_500, currency: "EUR", kind: "opening_anchor")
      source = @family.accounts.create!(name: "Cuenta hipoteca", owner: @user, balance: 30_000, currency: "EUR", accountable: Depository.new)

      get "/api/v1/loans/#{loan.account.id}", headers: api_headers(@key)
      assert_includes JSON.parse(response.body).dig("write_options", "source_accounts").map { |row| row["id"] }, source.id

      post "/api/v1/loans/#{loan.account.id}/prepayments", params: {
        prepayment: { paid_on: "2026-11-20", amount: "10000", mode: "reduce_term", fee: "0" }
      }, headers: api_headers(@key), as: :json
      assert_response :unprocessable_entity, "a managed loan only takes money it records itself"

      assert_difference -> { loan.prepayments.count } => 1, -> { Transfer.count } => 1 do
        post "/api/v1/loans/#{loan.account.id}/prepayments", params: {
          prepayment: { paid_on: "2026-11-20", amount: "10000", mode: "reduce_term", fee: "50", source_account_id: source.id }
        }, headers: api_headers(@key), as: :json
      end
      assert_response :created
      body = JSON.parse(response.body)
      assert_equal "reduce_term", body["mode"]
      assert_equal "10000.0", body.dig("amount", "amount")
      assert body["linked"]

      assert_difference -> { loan.prepayments.count } => -1, -> { Transfer.count } => -1 do
        delete "/api/v1/loans/#{loan.account.id}/prepayments/#{body['id']}", headers: api_headers(@key)
      end
      assert_response :no_content
    end
  end

  test "the paying account must be one the user can move money out of" do
    loan = build_structured_mortgage(family: @family)
    elsewhere = accounts(:depository)
    elsewhere.update_columns(currency: "USD")

    post "/api/v1/loans/#{loan.account.id}/prepayments", params: {
      prepayment: { paid_on: "2026-11-20", amount: "1000", mode: "reduce_term", source_account_id: elsewhere.id }
    }, headers: api_headers(@key), as: :json

    assert_response :unprocessable_entity
    assert_empty loan.prepayments.reload

    post "/api/v1/loans/#{loan.account.id}/prepayments", params: {
      prepayment: { paid_on: "2026-11-20", amount: "mil", mode: "reduce_term" }
    }, headers: api_headers(@key), as: :json
    assert_response :unprocessable_entity
  end
end
