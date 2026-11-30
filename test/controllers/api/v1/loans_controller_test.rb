# frozen_string_literal: true

require "test_helper"

class Api::V1::LoansControllerTest < ActionDispatch::IntegrationTest
  include StructuredLoanTestHelper

  setup do
    @user = users(:family_admin)
    @family = families(:dylan_family)
    ReferenceRate.delete_all

    @user.api_keys.active.destroy_all
    @api_key = ApiKey.create!(
      user: @user,
      name: "Test Read Key",
      scopes: [ "read" ],
      source: "web",
      display_key: "test_read_#{SecureRandom.hex(8)}"
    )
  end

  test "requires authentication" do
    get "/api/v1/loans"

    assert_response :unauthorized
    assert_equal "unauthorized", JSON.parse(response.body)["error"]
  end

  test "requires the read scope" do
    key = ApiKey.new(user: @user, name: "No Read Key", scopes: [], source: "web", display_key: "no_read_#{SecureRandom.hex(8)}")
    # Valid persisted API keys can only be read/read_write; this bypasses
    # validations to exercise the runtime insufficient-scope guard.
    key.save!(validate: false)

    get "/api/v1/loans", headers: api_headers(key)

    assert_response :forbidden
    assert_equal "insufficient_scope", JSON.parse(response.body)["error"]
  end

  test "lists only the loans the user can read, with their headline figures" do
    travel_to Date.new(2026, 11, 27) do
      loan = build_structured_mortgage(family: @family)

      get "/api/v1/loans", headers: api_headers(@api_key)

      assert_response :success
      body = JSON.parse(response.body)
      assert_equal "2026-11-27", body["as_of"]

      account_ids = body["loans"].map { |row| row.dig("account", "id") }
      assert_includes account_ids, loan.account.id
      assert_includes account_ids, accounts(:loan).id
      assert_not_includes account_ids, accounts(:depository).id
      assert body["loans"].all? { |row| row.dig("account", "account_type") == "loan" }

      row = body["loans"].find { |item| item.dig("account", "id") == loan.account.id }
      assert_equal "mortgage", row.dig("account", "subtype")
      summary = row["summary"]
      assert_equal "EUR", summary["currency"]
      assert_equal "157500.0", summary.dig("original_principal", "amount")
      assert_equal "1.5", summary["current_rate"]
      assert_equal "543.56", summary.dig("payment", "amount")
      assert_equal "2026-12-12", summary["next_payment_date"]
      assert_equal 12, summary["next_payment_number"]
      assert_equal 360, summary["term_months"]
      assert_equal "2055-12-12", summary["payoff_date"]
      assert summary["structured_rate"]
      assert_nil summary["principal_repaid"], "only a loan that posts its interest knows the split"
    end
  end

  test "shows the Bankinter mortgage: debt, instalment, rate revisions and schedule" do
    store_euribor(Date.new(2026, 9, 1) => BigDecimal("3.247"), Date.new(2026, 10, 1) => BigDecimal("3.2385909"))

    travel_to Date.new(2026, 11, 27) do
      loan = build_structured_mortgage(family: @family, interest_tracking: true)
      loan.rate_reviewer.record_due!
      # The lender's figures after eleven instalments: 3,834.90 of principal
      # and 2,144.26 of interest repaid.
      Loan::ContractWrites.allow do
        loan.account.entries.create!(
          date: Date.new(2026, 11, 12), amount: BigDecimal("2144.26"), currency: "EUR", name: "Intereses",
          source: Loan::InterestLedger::SOURCE, external_id: "2026-11-12",
          entryable: Transaction.new(kind: Loan::InterestLedger::KIND)
        )
      end
      loan.account.update_columns(balance: BigDecimal("153665.10"))

      get "/api/v1/loans/#{loan.account.id}", headers: api_headers(@api_key)

      assert_response :success
      body = JSON.parse(response.body)
      assert_equal loan.account.id, body.dig("account", "id")

      summary = body["summary"]
      assert_equal "153665.1", summary.dig("current_debt", "amount")
      assert_equal "3834.9", summary.dig("principal_repaid", "amount")
      assert_equal "2144.26", summary.dig("interest_paid", "amount")
      assert_in_delta 0.0243, summary["repaid_ratio"], 0.0001
      assert summary["interest_tracking"]

      instalment = body["current_instalment"]
      assert_equal 12, instalment["number"]
      assert_equal "2026-12-12", instalment["date"]
      assert_equal "543.56", instalment.dig("total", "amount")
      assert_equal BigDecimal("543.56"),
                   BigDecimal(instalment.dig("principal", "amount")) + BigDecimal(instalment.dig("interest", "amount"))
      assert_in_delta 1.0, instalment.dig("ratios", "principal") + instalment.dig("ratios", "interest"), 0.001

      rate = body["rate"]
      assert rate["structured"]
      assert_equal "1.5", rate["current_rate"]
      assert_equal "1.5", rate.dig("current", "rate")
      assert_equal "fixed", rate.dig("current", "rate_kind")
      assert_equal "2.7", rate.dig("current", "base_rate")
      assert_equal "1.2", rate.dig("current", "bonus_points")
      assert_equal "calculated", rate.dig("current", "status")

      upcoming = rate["next_revision"]
      assert_equal "2026-12-12", upcoming["effective_on"]
      assert_equal "projected", upcoming["status"]
      assert_equal "variable", upcoming["rate_kind"]
      assert_equal "euribor_12m", upcoming["reference_index"]
      assert_equal "2026-10-01", upcoming["index_month"]
      assert_equal "3.239", upcoming["index_value"]
      assert_equal "1.8", upcoming["spread"]
      assert_equal "3.839", upcoming["rate"]
      assert upcoming["composition"].present?
      # The revision on a payment date resizes the instalment after it.
      assert_equal "2027-01-12", upcoming["new_payment_date"]
      assert_operator BigDecimal(upcoming.dig("new_payment", "amount")), :>, BigDecimal("543.56")

      assert_equal [ "2025-12-12", "2026-12-12" ], rate["revisions"].map { |revision| revision["effective_on"] }
      assert_equal %w[fixed variable], rate["periods"].map { |period| period["rate_kind"] }
      assert_equal 3, rate["bonuses"].size
      assert rate["bonuses"].all? { |bonus| bonus["active"] }
      assert_equal "0.6", rate["bonuses"].first["points"]

      schedule = body["schedule"]
      assert_equal "EUR", schedule["currency"]
      assert_equal 360, schedule["payments"].size
      assert_equal 11, schedule["payments"].count { |payment| payment["past"] }
      assert_equal "153665.1", schedule["payments"][10]["ending_balance"]
      assert_equal "2055-12-12", schedule["payoff_date"]
    end
  end

  test "shows the terms, the index history and forecast, bonuses, prepayments and the contract" do
    store_euribor(Date.new(2026, 9, 1) => BigDecimal("3.247"), Date.new(2026, 10, 1) => BigDecimal("3.2385909"))

    travel_to Date.new(2026, 11, 27) do
      loan = build_structured_mortgage(family: @family)
      loan.rate_reviewer.record_due!
      loan.prepayments.create!(paid_on: Date.new(2026, 6, 20), amount: 3000, fee: 0, mode: "reduce_term")
      loan.reload

      get "/api/v1/loans/#{loan.account.id}", headers: api_headers(@api_key)

      assert_response :success
      body = JSON.parse(response.body)
      assert body["can_edit"], "the family admin owns the loan"

      terms = body["terms"]
      assert terms["mortgage"]
      assert_equal "daily", terms["interest_accrual"]
      assert_equal "2025-12-12", terms["origination_date"]
      assert_equal "2055-12-12", terms["maturity_date"]
      assert_equal 11, terms["months_elapsed"]
      assert_equal 349, terms["remaining_months"]
      assert_not terms["contract_managed"]
      assert_not terms["insurance"]
      assert_nil terms["leverage_ratio"], "no down payment recorded"

      rate = body["rate"]
      assert_not rate["exact_interest"], "interest is not posted"
      # Every revision still ahead, projected at the latest value held flat.
      forecast = rate["forecast"]
      assert_equal 29, forecast.size
      assert forecast.all? { |revision| revision["status"] == "projected" && revision["index_value"] == "3.239" }
      assert_equal "2026-12-12", forecast.first["effective_on"]
      assert_equal "2054-12-12", forecast.last["effective_on"]
      assert_nil rate["index_gap"]

      index = rate["index"]
      assert_equal "euribor_12m", index["key"]
      assert_equal "flat", index["assumption"]
      assert_equal({ "month" => "2026-10-01", "value" => "3.239", "source" => "ecb" }, index["latest"])
      assert_equal %w[2026-09-01 2026-10-01], index["history"].map { |row| row["month"] }

      assert_equal "157500.0", rate.dig("bonus_balance", "amount")
      life = rate["bonuses"].find { |bonus| bonus["kind"] == "life_insurance" }
      assert_equal "945.0", life.dig("annual_saving", "amount")
      assert_equal "768.87", life.dig("annual_net", "amount")

      schedule = body["schedule"]
      payments = schedule["payments"]
      assert_equal "1.5", payments.first["rate"]
      # December 2026's revision accrues from the 12 Dec instalment on.
      assert_equal "1.5", payments[11]["rate"]
      assert_equal "3.839", payments[12]["rate"]
      assert_equal "3000.0", payments.find { |payment| payment["date"] == "2026-07-12" }["prepayment"]
      assert_operator payments.size, :<, 360, "reducing the term ends the loan sooner"
      assert BigDecimal(schedule.dig("remaining_interest", "amount")).positive?
      assert schedule.dig("projection", "applicable")

      prepayment = body["prepayments"].sole
      assert_equal "2026-06-20", prepayment["paid_on"]
      assert_equal "3000.0", prepayment.dig("amount", "amount")
      assert_equal "reduce_term", prepayment["mode"]
      assert_not prepayment["linked"], "no movement reached the account"

      contract = body["contract"]
      assert_not contract["managed"]
      assert_nil contract["series"]
      assert_equal [], contract["foreign_entries"]
    end
  end

  test "names the account the instalment is paid from" do
    travel_to Date.new(2026, 11, 27) do
      loan = build_structured_mortgage(family: @family)
      household = Account.create!(family: @family, owner: @user, name: "Cuenta hogar", balance: 900, currency: "EUR",
                                  accountable: Depository.new)
      outflow = household.entries.create!(date: Date.new(2026, 11, 12), amount: BigDecimal("543.56"), currency: "EUR",
                                          name: "Cuota hipoteca", entryable: Transaction.new(kind: "loan_payment"))
      inflow = loan.account.entries.create!(date: Date.new(2026, 11, 12), amount: BigDecimal("-543.56"), currency: "EUR",
                                            name: "Cuota hipoteca", entryable: Transaction.new(kind: "funds_movement"))
      Transfer.create!(inflow_transaction: inflow.entryable, outflow_transaction: outflow.entryable, status: "confirmed")

      get "/api/v1/loans", headers: api_headers(@api_key)

      assert_response :success
      row = JSON.parse(response.body)["loans"].find { |item| item.dig("account", "id") == loan.account.id }
      assert_equal household.id, row.dig("summary", "paying_account_id")

      get "/api/v1/loans/#{accounts(:loan).id}", headers: api_headers(@api_key)
      assert_nil JSON.parse(response.body).dig("summary", "paying_account_id"), "nothing pays the fixture loan"
    end
  end

  test "a read-only share cannot edit the loan's terms" do
    travel_to Date.new(2026, 11, 27) do
      loan = build_structured_mortgage(family: @family)
      member = users(:family_member)
      loan.account.account_shares.find_or_initialize_by(user: member).update!(permission: "read_only")
      member.api_keys.active.destroy_all
      key = ApiKey.create!(user: member, name: "Member Read Key", scopes: [ "read" ], source: "web",
                           display_key: "member_read_#{SecureRandom.hex(8)}")

      get "/api/v1/loans/#{loan.account.id}", headers: api_headers(key)

      assert_response :success
      assert_equal false, JSON.parse(response.body)["can_edit"]
    end
  end

  test "simulates the loan as it stands with the defaults a form starts from" do
    store_euribor(Date.new(2026, 10, 1) => BigDecimal("3.239"))

    travel_to Date.new(2026, 11, 27) do
      loan = build_structured_mortgage(family: @family)

      assert_no_difference -> { Loan::RatePeriod.count + Loan::Prepayment.count + Loan::RateRevision.count } do
        get "/api/v1/loans/#{loan.account.id}/scenario", headers: api_headers(@api_key)
      end

      assert_response :success
      body = JSON.parse(response.body)
      assert body["structured"]
      assert_equal "2026-12-12", body.dig("inputs", "change_on"), "the change defaults to the next revision"
      assert_equal "2026-12-12", body.dig("inputs", "prepayment_on"), "the repayment defaults to the next instalment"
      assert_equal "3.239", body.dig("latest_index", "value")
      assert_equal "543.56", body.dig("baseline", "next_payment", "amount")
      assert_equal "2055-12-12", body.dig("baseline", "payoff_date")
      assert_nil body["proposal"]
      assert_nil body["net_saving"]
      assert_equal %w[-1.0 0.0 1.0 2.0], body["sensitivity"].map { |row| row["shift"] }
      assert_equal "5.239", body["sensitivity"].last["index_value"]
      assert body["sensitivity"].all? { |row| row["proposal"].nil? }
      assert_equal [], body["prepayment_modes"]
    end
  end

  test "simulates an extra repayment both ways and a switch to a fixed rate" do
    store_euribor(Date.new(2026, 10, 1) => BigDecimal("3.239"))

    travel_to Date.new(2026, 11, 27) do
      loan = build_structured_mortgage(family: @family)

      get "/api/v1/loans/#{loan.account.id}/scenario",
          params: { prepayment_amount: "10000", prepayment_on: "2027-01-12", prepayment_mode: "reduce_payment" },
          headers: api_headers(@api_key)

      assert_response :success
      body = JSON.parse(response.body)
      assert_equal "reduce_payment", body.dig("inputs", "prepayment_mode")
      assert BigDecimal(body.dig("net_saving", "amount")).positive?
      assert_equal 0, body["months_saved"], "a lower instalment keeps the term"
      assert_operator BigDecimal(body.dig("proposal", "payment_after_change", "amount")), :<,
                      BigDecimal(body.dig("baseline", "payment_after_change", "amount"))

      modes = body["prepayment_modes"].index_by { |row| row["mode"] }
      assert_equal %w[reduce_payment reduce_term], modes.keys.sort
      assert_operator modes["reduce_term"]["months_saved"], :>, 0
      assert_operator BigDecimal(modes["reduce_term"].dig("net_saving", "amount")), :>,
                      BigDecimal(modes["reduce_payment"].dig("net_saving", "amount"))

      get "/api/v1/loans/#{loan.account.id}/scenario",
          params: { change_kind: "fixed", change_on: "2026-12-12", change_rate: "2.5", change_cost: "500" },
          headers: api_headers(@api_key)

      assert_response :success
      body = JSON.parse(response.body)
      assert_equal "500.0", body.dig("proposal", "costs", "amount")
      assert body["sensitivity"].all? { |row| row["proposal"].present? }
      assert_equal [], body["prepayment_modes"]
    end
  end

  test "rejects scenario inputs that do not parse or do not validate" do
    travel_to Date.new(2026, 11, 27) do
      loan = build_structured_mortgage(family: @family)

      get "/api/v1/loans/#{loan.account.id}/scenario", params: { prepayment_amount: "mucho" }, headers: api_headers(@api_key)
      assert_response :unprocessable_entity
      assert_equal "validation_failed", JSON.parse(response.body)["error"]

      get "/api/v1/loans/#{loan.account.id}/scenario", params: { prepayment_amount: "100", prepayment_on: "12/01/2027" },
                                                       headers: api_headers(@api_key)
      assert_response :unprocessable_entity
      assert_match "prepayment_on", JSON.parse(response.body)["message"]

      get "/api/v1/loans/#{loan.account.id}/scenario", params: { change_kind: "fixed" }, headers: api_headers(@api_key)
      assert_response :unprocessable_entity
      assert JSON.parse(response.body)["errors"].any?
    end
  end

  test "a change of terms on a loan without rate periods cannot be simulated" do
    get "/api/v1/loans/#{accounts(:loan).id}/scenario", params: { change_kind: "fixed", change_rate: "2" },
                                                        headers: api_headers(@api_key)

    assert_response :unprocessable_entity
  end

  test "a loan that cannot be amortised cannot be simulated" do
    accounts(:loan).loan.update!(term_months: nil)

    get "/api/v1/loans/#{accounts(:loan).id}/scenario", headers: api_headers(@api_key)

    assert_response :unprocessable_entity
  end

  test "the scenario needs authentication and a loan the user can read" do
    get "/api/v1/loans/#{accounts(:loan).id}/scenario"
    assert_response :unauthorized

    get "/api/v1/loans/#{accounts(:depository).id}/scenario", headers: api_headers(@api_key)
    assert_response :not_found

    get "/api/v1/loans/not-a-uuid/scenario", headers: api_headers(@api_key)
    assert_response :not_found
  end

  test "a loan without structured rates answers with its column rate and no revisions" do
    travel_to Date.new(2026, 11, 27) do
      get "/api/v1/loans/#{accounts(:loan).id}", headers: api_headers(@api_key)

      assert_response :success
      body = JSON.parse(response.body)
      assert_equal "3.5", body.dig("rate", "current_rate")
      assert_not body.dig("rate", "structured")
      assert_nil body.dig("rate", "current")
      assert_nil body.dig("rate", "next_revision")
      assert_equal [], body.dig("rate", "revisions")
      assert_equal [], body.dig("rate", "periods")
      assert_equal [], body.dig("rate", "bonuses")
      assert_equal [], body.dig("rate", "forecast")
      assert_nil body.dig("rate", "index")
      assert_equal 360, body.dig("schedule", "payments").size
      assert_equal "3.5", body.dig("schedule", "payments", 0, "rate")
    end
  end

  test "a loan that cannot be amortised has no schedule or instalment" do
    accounts(:loan).loan.update!(term_months: nil)

    get "/api/v1/loans/#{accounts(:loan).id}", headers: api_headers(@api_key)

    assert_response :success
    body = JSON.parse(response.body)
    assert_nil body["schedule"]
    assert_nil body["current_instalment"]
    assert_nil body.dig("summary", "payment")
    assert_nil body.dig("summary", "payoff_date")
  end

  test "an account that is not a loan is not found" do
    get "/api/v1/loans/#{accounts(:depository).id}", headers: api_headers(@api_key)

    assert_response :not_found
    assert_equal "record_not_found", JSON.parse(response.body)["error"]
  end

  test "a malformed id is not found" do
    get "/api/v1/loans/not-a-uuid", headers: api_headers(@api_key)

    assert_response :not_found
  end

  test "another family's loan is not found" do
    other_user = users(:family_member)
    other_user.update!(family: families(:empty))
    other_user.api_keys.active.destroy_all
    other_key = ApiKey.create!(
      user: other_user,
      name: "Other Family Read Key",
      scopes: [ "read" ],
      source: "web",
      display_key: "other_family_read_#{SecureRandom.hex(8)}"
    )

    get "/api/v1/loans/#{accounts(:loan).id}", headers: api_headers(other_key)
    assert_response :not_found

    get "/api/v1/loans", headers: api_headers(other_key)
    assert_response :success
    assert_not_includes JSON.parse(response.body)["loans"].map { |row| row.dig("account", "id") }, accounts(:loan).id
  end

  test "creates a loan with its terms and edits them" do
    travel_to Date.new(2026, 11, 27) do
      write_key = read_write_key

      post "/api/v1/loans", params: { loan: {
        name: "Préstamo coche", balance: "18000", institution_name: "Banco", opening_balance_date: "2026-01-15",
        subtype: "auto", initial_balance: "20000", interest_rate: "5", rate_type: "fixed", term_months: 60,
        start_date: "2026-01-15", interest_accrual: "monthly"
      } }, headers: api_headers(write_key), as: :json

      assert_response :created
      body = JSON.parse(response.body)
      account = Account.find(body.dig("account", "id"))
      assert_equal "Loan", account.accountable_type
      assert_equal @user, account.owner
      assert_equal @family.currency, account.currency, "the family's currency by default"
      assert_equal "20000.0", body.dig("terms", "initial_balance")
      assert_equal 60, body.dig("terms", "term_months")
      assert body["can_edit"]

      patch "/api/v1/loans/#{account.id}", params: { loan: {
        name: "Coche", rate_type: "variable", interest_rate: "4.5",
        rate_changes: [ { effective_date: "2026-07-15", rate: "4.25" } ]
      } }, headers: api_headers(write_key), as: :json

      assert_response :success
      body = JSON.parse(response.body)
      assert_equal "Coche", account.reload.name
      assert_equal [ { "effective_date" => "2026-07-15", "rate" => "4.25" } ], body.dig("terms", "rate_changes")
      assert_equal "4.25", body.dig("rate", "current_rate")

      patch "/api/v1/loans/#{account.id}", params: { loan: { rate_changes: [] } }, headers: api_headers(write_key), as: :json
      assert_response :success
      assert_empty account.loan.reload.variable_rates
    end
  end

  test "rejects terms that do not validate or parse, and writes need the scope and permission" do
    write_key = read_write_key
    loan = accounts(:loan)

    patch "/api/v1/loans/#{loan.id}", params: { loan: { interest_accrual: "weekly" } }, headers: api_headers(write_key), as: :json
    assert_response :unprocessable_entity
    assert_equal "validation_failed", JSON.parse(response.body)["error"]

    patch "/api/v1/loans/#{loan.id}", params: { loan: { term_months: "treinta" } }, headers: api_headers(write_key), as: :json
    assert_response :unprocessable_entity

    post "/api/v1/loans", params: { loan: { name: "", balance: "1000" } }, headers: api_headers(write_key), as: :json
    assert_response :unprocessable_entity

    patch "/api/v1/loans/#{loan.id}", params: { loan: { name: "Otro" } }, headers: api_headers(@api_key), as: :json
    assert_response :forbidden
    assert_not_equal "Otro", loan.reload.name

    member = users(:family_member)
    structured = build_structured_mortgage(family: @family)
    structured.account.account_shares.find_or_initialize_by(user: member).update!(permission: "read_only")
    member.api_keys.active.destroy_all
    member_key = ApiKey.create!(user: member, name: "Member Write Key", scopes: [ "read_write" ], source: "web",
                                display_key: "member_write_#{SecureRandom.hex(8)}")
    patch "/api/v1/loans/#{structured.account.id}", params: { loan: { name: "Otro" } }, headers: api_headers(member_key), as: :json
    assert_response :forbidden
  end

  test "draws the balance chart for a period" do
    travel_to Date.new(2026, 11, 27) do
      loan = build_structured_mortgage(family: @family)

      get "/api/v1/loans/#{loan.account.id}/payoff_chart", headers: api_headers(@api_key)
      assert_response :success
      body = JSON.parse(response.body)
      assert_equal "all_time", body["period"]
      assert_includes body["periods"], "last_365_days"
      chart = body["chart"]
      assert_equal "2025-12-12", chart["domain_start"]
      assert_equal({ "date" => "2025-12-12", "balance" => 157_500.0 }, chart["scheduled"].first)
      assert_equal "2026-11-27", chart["projected"].first["date"]

      get "/api/v1/loans/#{loan.account.id}/payoff_chart", params: { period: "current_year" }, headers: api_headers(@api_key)
      assert_response :success
      assert_equal "2026-01-01", JSON.parse(response.body).dig("chart", "domain_start")

      get "/api/v1/loans/#{loan.account.id}/payoff_chart", params: { period: "last_7_days" }, headers: api_headers(@api_key)
      assert_response :unprocessable_entity
    end
  end

  test "lists the interest the loan posted with how it was worked out" do
    travel_to Date.new(2026, 11, 27) do
      loan = build_structured_mortgage(family: @family, interest_tracking: true)
      Loan::ContractWrites.allow do
        loan.account.entries.create!(date: MORTGAGE_START, amount: 157_500, currency: "EUR", name: "Apertura",
                                     entryable: Valuation.new(kind: "opening_anchor"))
      end
      Loan::InterestLedger.new(loan.reload).refresh!

      get "/api/v1/loans/#{loan.account.id}/interest_entries", headers: api_headers(@api_key)

      assert_response :success
      entries = JSON.parse(response.body)["interest_entries"]
      first = entries.last
      assert_equal "2026-01-12", first["date"]
      assert_equal "200.65", first.dig("amount", "amount")
      assert_equal "2025-12-12", first["from"]
      assert_equal 31, first["days"]
      assert_equal "daily", first["accrual"]
      assert_equal "1.5", first["rates"].first["rate"]
    end
  end

  private
    def read_write_key
      ApiKey.create!(user: @user, name: "Test Write Key", scopes: [ "read_write" ], source: "web",
                     display_key: "test_write_#{SecureRandom.hex(8)}")
    end
end
