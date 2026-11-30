# frozen_string_literal: true

require "test_helper"

class Api::V1::Loans::ForeignEntriesControllerTest < ActionDispatch::IntegrationTest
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

  test "a movement outside the contract is removed, the contract's own entries never are" do
    travel_to Date.new(2026, 11, 27) do
      loan = build_structured_mortgage(family: @family)
      create_valuation(account: loan.account, date: MORTGAGE_START, amount: 157_500, currency: "EUR", kind: "opening_anchor")
      stray = create_valuation(account: loan.account, date: Date.new(2026, 6, 1), amount: 150_000, currency: "EUR")
      loan.update!(interest_tracking: true)
      Loan::InterestLedger.new(loan.reload).refresh!
      interest = loan.account.entries.find_by!(source: Loan::InterestLedger::SOURCE, date: Date.new(2026, 1, 12))

      get "/api/v1/loans/#{loan.account.id}", headers: api_headers(@key)
      assert_equal [ stray.id ], JSON.parse(response.body).dig("contract", "foreign_entries").map { |row| row["id"] }

      delete "/api/v1/loans/#{loan.account.id}/foreign_entries/#{interest.id}", headers: api_headers(@key)
      assert_response :not_found
      assert interest.reload.persisted?

      delete "/api/v1/loans/#{loan.account.id}/foreign_entries/#{stray.id}", headers: api_headers(@key)
      assert_response :no_content
      assert_not Entry.exists?(stray.id)
    end
  end

  test "a loan that is not contract-managed has nothing to remove here" do
    loan = build_structured_mortgage(family: @family)
    entry = create_valuation(account: loan.account, date: Date.new(2026, 6, 1), amount: 150_000, currency: "EUR")

    delete "/api/v1/loans/#{loan.account.id}/foreign_entries/#{entry.id}", headers: api_headers(@key)

    assert_response :not_found
    assert Entry.exists?(entry.id)
  end
end
