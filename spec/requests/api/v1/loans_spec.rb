# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'API V1 Loans', type: :request do
  let(:family) do
    Family.create!(
      name: 'API Family',
      currency: 'EUR',
      locale: 'en',
      date_format: '%d-%m-%Y'
    )
  end

  let(:user) do
    family.users.create!(
      email: 'api-user@example.com',
      password: 'password123',
      password_confirmation: 'password123'
    )
  end

  let(:api_key) do
    key = ApiKey.generate_secure_key
    ApiKey.create!(
      user: user,
      name: 'API Docs Key',
      key: key,
      scopes: %w[read_write],
      source: 'web'
    )
  end

  let(:'X-Api-Key') { api_key.plain_key }

  # A Spanish variable mortgage: a fixed first year, then 12-month Euribor
  # plus a spread, discounted by bonuses.
  let!(:mortgage) do
    start = Date.new(2025, 12, 12)
    ReferenceRate.create!(index_key: 'euribor_12m', month: Date.new(2026, 10, 1), value: 2.2, source: 'ecb')
    account = Account.create!(
      family: family,
      owner: user,
      name: 'Hipoteca',
      balance: 157_500,
      currency: 'EUR',
      accountable: Loan.new(
        subtype: 'mortgage',
        rate_type: 'variable',
        interest_rate: 1.5,
        term_months: 360,
        start_date: start,
        initial_balance: 157_500,
        interest_accrual: 'daily'
      )
    )
    loan = account.loan
    loan.rate_periods.create!(starts_on: start, rate_kind: 'fixed', base_rate: 2.70, review_interval_months: 12)
    loan.rate_periods.create!(starts_on: start >> 12, rate_kind: 'variable', reference_index: 'euribor_12m',
                              spread: 1.80, review_interval_months: 12)
    loan.rate_bonuses.create!(name: 'Seguro de vida', kind: 'life_insurance', points: 0.6, annual_cost: 176.13)
    loan.rate_bonuses.create!(name: 'Cuenta nómina', kind: 'payroll', points: 0.6, annual_cost: 0)
    account
  end

  let!(:checking_account) do
    Account.create!(
      family: family,
      owner: user,
      name: 'Checking Account',
      balance: 1500.50,
      currency: 'EUR',
      accountable: Depository.create!
    )
  end

  path '/api/v1/loans' do
    get 'List loans' do
      description 'Loan accounts the user can read, each with its headline figures for today: debt, original ' \
                  'principal, share repaid, rate in force, next instalment and payoff date. Read-only.'
      tags 'Loans'
      security [ { apiKeyAuth: [] } ]
      produces 'application/json'

      response '200', 'loans listed' do
        schema '$ref' => '#/components/schemas/LoanCollection'

        run_test!
      end

      response '401', 'unauthorized' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:'X-Api-Key') { 'invalid-key' }

        run_test!
      end
    end

    post 'Create a loan' do
      description 'Creates a loan account with its terms, as the classic new-loan form: the current debt opens the ' \
                  'account (on opening_balance_date) and the terms describe the contract. Answers with the loan detail.'
      tags 'Loans'
      security [ { apiKeyAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        required: %w[loan],
        properties: {
          loan: {
            allOf: [
              {
                type: :object,
                required: %w[name],
                properties: {
                  name: { type: :string },
                  balance: { type: :string, description: 'Current debt' },
                  currency: { type: :string, description: 'Defaults to the family currency' },
                  institution_name: { type: :string },
                  opening_balance_date: { type: :string, format: :date }
                }
              },
              { '$ref' => '#/components/schemas/LoanTermsInput' }
            ]
          }
        }
      }

      response '201', 'loan created' do
        schema '$ref' => '#/components/schemas/LoanDetail'

        let(:body) do
          { loan: { name: 'Coche', balance: '18000', initial_balance: '20000', interest_rate: '5', rate_type: 'fixed',
                    term_months: 60, start_date: Date.current.prev_year.iso8601, interest_accrual: 'monthly' } }
        end

        run_test!
      end

      response '422', 'invalid loan' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:body) { { loan: { name: '', balance: '1000' } } }

        run_test!
      end
    end
  end

  path '/api/v1/loans/{id}' do
    parameter name: :id, in: :path, required: true, description: 'Loan account ID',
              schema: { type: :string, format: :uuid }

    get 'Retrieve a loan' do
      description 'The loan figures computed by Relay for today: the instalment due next split into principal, ' \
                  'interest and insurance; the rate in force, its composition, the next revision with its estimated ' \
                  'rate and instalment, recorded and projected revisions, rate periods and bonuses; and the full ' \
                  'amortization schedule. Loans without structured rates return empty revision lists, and loans ' \
                  'that cannot be amortised return a null schedule and instalment. Read-only.'
      tags 'Loans'
      security [ { apiKeyAuth: [] } ]
      produces 'application/json'

      let(:id) { mortgage.id }

      response '200', 'loan retrieved' do
        schema '$ref' => '#/components/schemas/LoanDetail'

        run_test!
      end

      response '401', 'unauthorized' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:'X-Api-Key') { nil }

        run_test!
      end

      response '404', 'loan not found or not a loan account' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:id) { checking_account.id }

        run_test!
      end
    end

    patch 'Update a loan' do
      description 'Changes the name and terms of a loan, as the classic loan form. Turning interest posting on closes ' \
                  'the contract (the account then only takes the loan\'s own movements). Needs owner or full-control ' \
                  'permission. Answers with the loan detail.'
      tags 'Loans'
      security [ { apiKeyAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        required: %w[loan],
        properties: {
          loan: {
            allOf: [
              { type: :object, properties: { name: { type: :string } } },
              { '$ref' => '#/components/schemas/LoanTermsInput' }
            ]
          }
        }
      }

      let(:id) { mortgage.id }

      response '200', 'loan updated' do
        schema '$ref' => '#/components/schemas/LoanDetail'

        let(:body) { { loan: { name: 'Hipoteca vivienda', down_payment: '40000' } } }

        run_test!
      end

      response '422', 'invalid terms' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:body) { { loan: { interest_accrual: 'weekly' } } }

        run_test!
      end
    end
  end

  path '/api/v1/loans/{id}/payoff_chart' do
    parameter name: :id, in: :path, required: true, description: 'Loan account ID',
              schema: { type: :string, format: :uuid }
    parameter name: :period, in: :query, required: false,
              schema: { type: :string, enum: Loan::PayoffChart::WINDOW_KEYS }, description: 'Defaults to the whole life'

    get 'Loan balance chart' do
      description 'The balance chart of the loan page: the recorded debt, the original contract and where the debt of ' \
                  'today is heading, over one of the chart periods. Read-only.'
      tags 'Loans'
      security [ { apiKeyAuth: [] } ]
      produces 'application/json'

      let(:id) { mortgage.id }

      response '200', 'chart series' do
        schema '$ref' => '#/components/schemas/LoanPayoffChart'

        let(:period) { 'last_365_days' }

        run_test!
      end

      response '422', 'unknown period' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:period) { 'last_7_days' }

        run_test!
      end
    end
  end

  path '/api/v1/loans/{id}/interest_entries' do
    parameter name: :id, in: :path, required: true, description: 'Loan account ID',
              schema: { type: :string, format: :uuid }

    get 'Posted loan interest' do
      description 'The interest a loan that posts it charged to its account, newest first, each with the period, ' \
                  'days, average balance, rates and accrual method it was worked out from. Read-only.'
      tags 'Loans'
      security [ { apiKeyAuth: [] } ]
      produces 'application/json'

      let(:id) { mortgage.id }

      response '200', 'interest entries' do
        schema '$ref' => '#/components/schemas/LoanInterestEntries'

        run_test!
      end
    end
  end

  path '/api/v1/loans/{id}/scenario' do
    parameter name: :id, in: :path, required: true, description: 'Loan account ID',
              schema: { type: :string, format: :uuid }
    parameter name: :index_shift, in: :query, required: false, schema: { type: :number },
              description: 'Points added to the latest index value for every projected revision (-10 to 10)'
    parameter name: :change_kind, in: :query, required: false, schema: { type: :string, enum: %w[fixed variable] },
              description: 'Hypothetical new terms from change_on: a fixed rate or another variable offer (structured loans only)'
    parameter name: :change_on, in: :query, required: false, schema: { type: :string, format: :date },
              description: 'When the new terms start; defaults to the next revision'
    parameter name: :change_rate, in: :query, required: false, schema: { type: :number }, description: 'Final fixed rate, in percent'
    parameter name: :change_spread, in: :query, required: false, schema: { type: :number }, description: 'Spread over the index, in percent'
    parameter name: :change_cost, in: :query, required: false, schema: { type: :number }, description: 'One-off cost of the change'
    parameter name: :keep_bonuses, in: :query, required: false, schema: { type: :boolean }, description: 'Whether the new terms keep the bonuses'
    parameter name: :prepayment_amount, in: :query, required: false, schema: { type: :number }, description: 'Extra repayment'
    parameter name: :prepayment_on, in: :query, required: false, schema: { type: :string, format: :date },
              description: 'Date of the extra repayment; defaults to the next instalment'
    parameter name: :prepayment_mode, in: :query, required: false, schema: { type: :string, enum: %w[reduce_term reduce_payment] }
    parameter name: :prepayment_fee, in: :query, required: false, schema: { type: :number }, description: 'Fee on the extra repayment'

    get 'Simulate a loan scenario' do
      description 'A what-if computed with the loan\'s own engine and never saved: the loan as it stands against a ' \
                  'change of terms and/or an extra repayment under an index shift, the comparison at -1/0/+1/+2 ' \
                  'index points, and an extra repayment applied both ways (reduce term, reduce instalment). Read-only.'
      tags 'Loans'
      security [ { apiKeyAuth: [] } ]
      produces 'application/json'

      let(:id) { mortgage.id }

      response '200', 'scenario simulated' do
        schema '$ref' => '#/components/schemas/LoanScenario'

        let(:prepayment_amount) { 10_000 }
        let(:prepayment_on) { (Date.current.next_month.beginning_of_month + 11).iso8601 }

        run_test!
      end

      response '422', 'invalid scenario' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:change_kind) { 'fixed' }

        run_test!
      end

      response '404', 'loan not found or not a loan account' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:id) { checking_account.id }

        run_test!
      end
    end
  end
end
