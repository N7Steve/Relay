# frozen_string_literal: true

require "test_helper"

class Api::V1::Loans::RateRevisionsControllerTest < ActionDispatch::IntegrationTest
  include StructuredLoanTestHelper

  setup do
    @user = users(:family_admin)
    @family = families(:dylan_family)
    ReferenceRate.delete_all
    @user.api_keys.active.destroy_all
    @key = ApiKey.create!(user: @user, name: "Loan Write Key", scopes: [ "read_write" ], source: "web",
                          display_key: "loan_write_#{SecureRandom.hex(8)}")
    store_euribor(Date.new(2026, 11, 1) => BigDecimal("3.3"))
  end

  test "confirming a revision freezes the lender's figures and recalculating leaves it alone" do
    travel_to Date.new(2026, 12, 13) do
      loan = build_structured_mortgage(family: @family)
      loan.rate_reviewer.record_due!
      revision = loan.rate_revisions.find_by!(effective_on: Date.new(2026, 12, 12))

      patch "/api/v1/loans/#{loan.account.id}/rate_revisions/#{revision.id}",
            params: { rate_revision: { rate: "3.899", index_value: "3.299" } }, headers: api_headers(@key), as: :json

      assert_response :success
      body = JSON.parse(response.body)
      assert_equal "confirmed", body["status"]
      assert_equal "3.899", body["rate"]
      assert_equal revision.id, body["id"]
      assert revision.reload.confirmed?

      post "/api/v1/loans/#{loan.account.id}/rate_review", params: { recalculate: true }, headers: api_headers(@key), as: :json
      assert_response :success
      assert JSON.parse(response.body)["recalculated"]
      assert_equal BigDecimal("3.899"), revision.reload.rate, "confirmed revisions are never recalculated"
    end
  end

  test "deleting a revision lets it be recorded again from the current terms" do
    travel_to Date.new(2026, 12, 13) do
      loan = build_structured_mortgage(family: @family)
      loan.rate_reviewer.record_due!
      revision = loan.rate_revisions.find_by!(effective_on: Date.new(2026, 12, 12))
      revision.update!(rate: 4, status: "confirmed")

      delete "/api/v1/loans/#{loan.account.id}/rate_revisions/#{revision.id}", headers: api_headers(@key)

      assert_response :no_content
      recorded = loan.rate_revisions.find_by!(effective_on: Date.new(2026, 12, 12))
      assert_equal "calculated", recorded.status
      assert_equal BigDecimal("3.9"), recorded.rate
    end
  end

  test "reviewing now records the revisions due and a bad rate is rejected" do
    travel_to Date.new(2026, 12, 13) do
      loan = build_structured_mortgage(family: @family)

      assert_difference -> { loan.rate_revisions.count }, 2 do
        post "/api/v1/loans/#{loan.account.id}/rate_review", headers: api_headers(@key), as: :json
      end
      assert_response :success
      assert_equal false, JSON.parse(response.body)["recalculated"]

      revision = loan.rate_revisions.last
      patch "/api/v1/loans/#{loan.account.id}/rate_revisions/#{revision.id}", params: { rate_revision: { rate: "-1" } },
                                                                              headers: api_headers(@key), as: :json
      assert_response :unprocessable_entity
      assert_equal "calculated", revision.reload.status
    end
  end
end
