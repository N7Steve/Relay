# frozen_string_literal: true

require "test_helper"

class Api::V1::Loans::RatePeriodsControllerTest < ActionDispatch::IntegrationTest
  include StructuredLoanTestHelper

  setup do
    @user = users(:family_admin)
    @family = families(:dylan_family)
    ReferenceRate.delete_all
    @user.api_keys.active.destroy_all
    @key = ApiKey.create!(user: @user, name: "Loan Write Key", scopes: [ "read_write" ], source: "web",
                          display_key: "loan_write_#{SecureRandom.hex(8)}")
  end

  test "adding a period records the revisions already due" do
    travel_to Date.new(2026, 11, 27) do
      account = accounts(:loan)
      account.loan.update!(start_date: MORTGAGE_START, term_months: 360, initial_balance: 157_500)

      assert_difference -> { account.loan.rate_revisions.count }, 1 do
        post "/api/v1/loans/#{account.id}/rate_periods", params: {
          rate_period: { starts_on: "2025-12-12", rate_kind: "fixed", base_rate: "1.5", review_interval_months: 12, applies_bonuses: true }
        }, headers: api_headers(@key), as: :json
      end

      assert_response :created
      body = JSON.parse(response.body)
      assert_equal "fixed", body["rate_kind"]
      assert_equal "1.5", body["base_rate"]
      assert body["id"].present?

      get "/api/v1/loans/#{account.id}", headers: api_headers(@key)
      assert_equal [ body["id"] ], JSON.parse(response.body).dig("rate", "periods").map { |period| period["id"] }
    end
  end

  test "correcting a period records its calculated revisions again and deleting them all goes back to the columns" do
    store_euribor(Date.new(2026, 11, 1) => BigDecimal("3.3"))

    travel_to Date.new(2026, 12, 13) do
      loan = build_structured_mortgage(family: @family)
      loan.rate_reviewer.record_due!
      variable = loan.rate_periods.find_by!(rate_kind: "variable")
      assert_equal BigDecimal("3.9"), loan.rate_revisions.find_by!(effective_on: Date.new(2026, 12, 12)).rate

      patch "/api/v1/loans/#{loan.account.id}/rate_periods/#{variable.id}", params: { rate_period: { spread: "1.5" } },
                                                                            headers: api_headers(@key), as: :json

      assert_response :success
      assert_equal BigDecimal("3.6"), loan.rate_revisions.find_by!(effective_on: Date.new(2026, 12, 12)).rate

      loan.rate_periods.each do |period|
        delete "/api/v1/loans/#{loan.account.id}/rate_periods/#{period.id}", headers: api_headers(@key)
        assert_response :no_content
      end
      assert_not loan.reload.structured_rate?
    end
  end

  test "an invalid period is a validation error and a malformed value a 422" do
    url = "/api/v1/loans/#{accounts(:loan).id}/rate_periods"

    post url, params: { rate_period: { starts_on: "", rate_kind: "variable", review_interval_months: 12 } }, headers: api_headers(@key), as: :json
    assert_response :unprocessable_entity
    assert_equal "validation_failed", JSON.parse(response.body)["error"]

    post url, params: { rate_period: { starts_on: "12/12/2025", rate_kind: "fixed", base_rate: "2" } }, headers: api_headers(@key), as: :json
    assert_response :unprocessable_entity

    post url, params: { rate_period: { starts_on: "2025-12-12", rate_kind: "fixed", base_rate: "dos" } }, headers: api_headers(@key), as: :json
    assert_response :unprocessable_entity
    assert_empty accounts(:loan).loan.rate_periods
  end

  test "writing needs the read_write scope and permission on the loan" do
    read_key = ApiKey.create!(user: @user, name: "Loan Read Key", scopes: [ "read" ], source: "web",
                              display_key: "loan_read_#{SecureRandom.hex(8)}")
    params = { rate_period: { starts_on: "2025-12-12", rate_kind: "fixed", base_rate: "2", review_interval_months: 12 } }

    post "/api/v1/loans/#{accounts(:loan).id}/rate_periods", params: params, headers: api_headers(read_key), as: :json
    assert_response :forbidden

    loan = build_structured_mortgage(family: @family)
    member = users(:family_member)
    loan.account.account_shares.find_or_initialize_by(user: member).update!(permission: "read_only")
    member.api_keys.active.destroy_all
    member_key = ApiKey.create!(user: member, name: "Member Key", scopes: [ "read_write" ], source: "web",
                                display_key: "member_write_#{SecureRandom.hex(8)}")

    assert_no_difference -> { loan.rate_periods.count } do
      post "/api/v1/loans/#{loan.account.id}/rate_periods", params: params, headers: api_headers(member_key), as: :json
    end
    assert_response :forbidden

    post "/api/v1/loans/#{loan.account.id}/rate_periods", params: params, as: :json
    assert_response :unauthorized
  end

  test "another family's loan, a non-loan account and an unknown period are not found" do
    params = { rate_period: { starts_on: "2025-12-12", rate_kind: "fixed", base_rate: "2", review_interval_months: 12 } }

    post "/api/v1/loans/#{accounts(:depository).id}/rate_periods", params: params, headers: api_headers(@key), as: :json
    assert_response :not_found

    loan = build_structured_mortgage(family: @family)
    delete "/api/v1/loans/#{loan.account.id}/rate_periods/#{SecureRandom.uuid}", headers: api_headers(@key)
    assert_response :not_found

    other = accounts(:loan)
    other.update_columns(family_id: families(:empty).id)
    post "/api/v1/loans/#{other.id}/rate_periods", params: params, headers: api_headers(@key), as: :json
    assert_response :not_found
  end
end
