# frozen_string_literal: true

require "test_helper"

class Api::V1::Loans::ReferenceRatesControllerTest < ActionDispatch::IntegrationTest
  include StructuredLoanTestHelper

  setup do
    @user = users(:family_admin)
    @family = families(:dylan_family)
    ReferenceRate.delete_all
    @user.api_keys.active.destroy_all
    @key = ApiKey.create!(user: @user, name: "Loan Write Key", scopes: [ "read_write" ], source: "web",
                          display_key: "loan_write_#{SecureRandom.hex(8)}")
  end

  test "index values typed by hand need a super admin" do
    travel_to Date.new(2026, 11, 27) do
      loan = build_structured_mortgage(family: @family)
      params = { reference_rate: { index_key: "euribor_12m", month: "2026-10", value: "3.239" } }

      post "/api/v1/loans/#{loan.account.id}/reference_rates", params: params, headers: api_headers(@key), as: :json
      assert_response :forbidden
      assert_nil ReferenceRate.find_by(month: Date.new(2026, 10, 1)), "a family admin administers one family, not the instance"

      get "/api/v1/loans/#{loan.account.id}", headers: api_headers(@key)
      assert_equal false, JSON.parse(response.body)["can_edit_index"]

      @user.update!(role: "super_admin")
      post "/api/v1/loans/#{loan.account.id}/reference_rates", params: params, headers: api_headers(@key), as: :json

      assert_response :created
      body = JSON.parse(response.body)
      assert_equal "2026-10-01", body["month"]
      assert_equal "manual", body["source"]
      assert_equal BigDecimal("3.239"), ReferenceRate.find_by!(month: Date.new(2026, 10, 1)).value

      get "/api/v1/loans/#{loan.account.id}", headers: api_headers(@key)
      assert JSON.parse(response.body)["can_edit_index"]
    end
  end

  test "a month or index that does not parse is rejected" do
    @user.update!(role: "super_admin")
    loan = build_structured_mortgage(family: @family)
    url = "/api/v1/loans/#{loan.account.id}/reference_rates"

    post url, params: { reference_rate: { index_key: "euribor_12m", month: "octubre", value: "3" } }, headers: api_headers(@key), as: :json
    assert_response :unprocessable_entity

    post url, params: { reference_rate: { index_key: "libor", month: "2026-10", value: "3" } }, headers: api_headers(@key), as: :json
    assert_response :unprocessable_entity
    assert_equal 0, ReferenceRate.count
  end
end
