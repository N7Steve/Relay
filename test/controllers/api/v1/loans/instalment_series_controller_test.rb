# frozen_string_literal: true

require "test_helper"

class Api::V1::Loans::InstalmentSeriesControllerTest < ActionDispatch::IntegrationTest
  include StructuredLoanTestHelper

  setup do
    @user = users(:family_admin)
    @family = families(:dylan_family)
    ReferenceRate.delete_all
    @user.api_keys.active.destroy_all
    @key = ApiKey.create!(user: @user, name: "Loan Write Key", scopes: [ "read_write" ], source: "web",
                          display_key: "loan_write_#{SecureRandom.hex(8)}")
    @source = @family.accounts.create!(name: "Cuenta hipoteca", owner: @user, balance: 5_000, currency: "EUR", accountable: Depository.new)
  end

  test "the loan adopts an existing Agenda series offered as a candidate" do
    travel_to Date.new(2026, 11, 27) do
      loan = build_structured_mortgage(family: @family)
      series = ScheduledPayment.create!(
        family: @family, account: @source, target_account: loan.account, payment_type: "transfer",
        title: "Cuota Hipoteca", amount: 543.56, currency: "EUR", frequency: "monthly",
        start_date: Date.new(2026, 1, 12), next_run_date: Date.new(2026, 12, 12)
      )
      series.update_columns(next_run_date: Date.new(2026, 12, 12))

      get "/api/v1/loans/#{loan.account.id}", headers: api_headers(@key)
      candidates = JSON.parse(response.body).dig("write_options", "series_candidates")
      assert_equal [ series.id ], candidates.map { |row| row["id"] }

      post "/api/v1/loans/#{loan.account.id}/instalment_series", params: { instalment_series: { scheduled_payment_id: series.id } },
                                                                 headers: api_headers(@key), as: :json

      assert_response :created
      assert_equal series.id, JSON.parse(response.body)["id"]
      assert_equal loan, series.reload.loan

      post "/api/v1/loans/#{loan.account.id}/instalment_series", params: { instalment_series: { source_account_id: @source.id } },
                                                                 headers: api_headers(@key), as: :json
      assert_response :conflict
    end
  end

  test "the loan creates its series from a paying account, and needs one" do
    travel_to Date.new(2026, 11, 27) do
      loan = build_structured_mortgage(family: @family)

      post "/api/v1/loans/#{loan.account.id}/instalment_series", params: { instalment_series: { title: "" } },
                                                                 headers: api_headers(@key), as: :json
      assert_response :unprocessable_entity

      post "/api/v1/loans/#{loan.account.id}/instalment_series", params: {
        instalment_series: { source_account_id: @source.id, title: "Cuota de la hipoteca" }
      }, headers: api_headers(@key), as: :json

      assert_response :created
      body = JSON.parse(response.body)
      assert_equal "Cuota de la hipoteca", body["title"]
      assert_equal "2026-12-12", body["next_run_date"]
      assert_equal "543.56", body.dig("amount", "amount")
      assert_equal @source, loan.reload.instalment_series.account
    end
  end

  # A member with full control of a shared mortgage must not see or take over
  # a series their partner pays from an account the member cannot write.
  test "a partner's private series is neither offered nor adopted" do
    travel_to Date.new(2026, 11, 27) do
      loan = build_structured_mortgage(family: @family)
      member = users(:family_member)
      loan.account.account_shares.create!(user: member, permission: "full_control", include_in_finances: true)
      series = ScheduledPayment.create!(
        family: @family, account: @source, target_account: loan.account, payment_type: "transfer",
        title: "Cuota privada", amount: 543.56, currency: "EUR", frequency: "monthly",
        start_date: Date.new(2026, 1, 12), next_run_date: Date.new(2026, 12, 12)
      )
      member.api_keys.active.destroy_all
      member_key = ApiKey.create!(user: member, name: "Member Loan Key", scopes: [ "read_write" ], source: "web",
                                  display_key: "loan_member_#{SecureRandom.hex(8)}")

      get "/api/v1/loans/#{loan.account.id}", headers: api_headers(member_key)
      assert_response :success
      assert_equal [], JSON.parse(response.body).dig("write_options", "series_candidates")

      post "/api/v1/loans/#{loan.account.id}/instalment_series", params: { instalment_series: { scheduled_payment_id: series.id } },
                                                                 headers: api_headers(member_key), as: :json

      assert_response :unprocessable_entity
      assert_nil series.reload.loan_id
      assert_nil loan.reload.instalment_series
    end
  end
end
