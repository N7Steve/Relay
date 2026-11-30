# frozen_string_literal: true

require "test_helper"

class Api::V1::Loans::RateBonusesControllerTest < ActionDispatch::IntegrationTest
  include StructuredLoanTestHelper

  setup do
    @user = users(:family_admin)
    @family = families(:dylan_family)
    ReferenceRate.delete_all
    @user.api_keys.active.destroy_all
    @key = ApiKey.create!(user: @user, name: "Loan Write Key", scopes: [ "read_write" ], source: "web",
                          display_key: "loan_write_#{SecureRandom.hex(8)}")
  end

  test "bonuses are added, switched off and removed" do
    travel_to Date.new(2026, 11, 27) do
      loan = build_structured_mortgage(family: @family, bonuses: false)

      post "/api/v1/loans/#{loan.account.id}/rate_bonuses", params: {
        rate_bonus: { name: "Seguro de vida", kind: "life_insurance", points: "0.6", annual_cost: "176.13" }
      }, headers: api_headers(@key), as: :json

      assert_response :created
      body = JSON.parse(response.body)
      assert body["active"], "a new bonus starts active"
      assert_equal "0.6", body["points"]
      assert_equal "176.13", body.dig("annual_cost", "amount")
      bonus = loan.rate_bonuses.reload.sole

      patch "/api/v1/loans/#{loan.account.id}/rate_bonuses/#{bonus.id}", params: { rate_bonus: { active: false } },
                                                                          headers: api_headers(@key), as: :json
      assert_response :success
      assert_not bonus.reload.active?

      delete "/api/v1/loans/#{loan.account.id}/rate_bonuses/#{bonus.id}", headers: api_headers(@key)
      assert_response :no_content
      assert_empty loan.rate_bonuses.reload
    end
  end

  test "an invalid bonus is a validation error" do
    loan = build_structured_mortgage(family: @family, bonuses: false)

    post "/api/v1/loans/#{loan.account.id}/rate_bonuses", params: { rate_bonus: { name: "", points: "0.3" } },
                                                         headers: api_headers(@key), as: :json

    assert_response :unprocessable_entity
    assert_equal "validation_failed", JSON.parse(response.body)["error"]
    assert_empty loan.rate_bonuses.reload
  end
end
