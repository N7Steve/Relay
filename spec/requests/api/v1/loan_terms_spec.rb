# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'API V1 Loan terms', type: :request do
  let(:family) do
    Family.create!(name: 'API Family', currency: 'EUR', locale: 'en', date_format: '%d-%m-%Y')
  end

  let(:user) do
    family.users.create!(email: 'api-user@example.com', password: 'password123', password_confirmation: 'password123',
                         role: 'super_admin')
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

  let(:start) { Date.current.prev_year.beginning_of_month + 11 }

  let!(:mortgage) do
    ReferenceRate.create!(index_key: 'euribor_12m', month: Date.current.prev_month.beginning_of_month, value: 2.2, source: 'ecb')
    account = Account.create!(
      family: family, owner: user, name: 'Hipoteca', balance: 157_500, currency: 'EUR',
      accountable: Loan.new(subtype: 'mortgage', rate_type: 'variable', interest_rate: 1.5, term_months: 360,
                            start_date: start, initial_balance: 157_500, interest_accrual: 'daily')
    )
    loan = account.loan
    loan.rate_periods.create!(starts_on: start, rate_kind: 'fixed', base_rate: 2.70, review_interval_months: 12)
    loan.rate_periods.create!(starts_on: start >> 12, rate_kind: 'variable', reference_index: 'euribor_12m',
                              spread: 1.80, review_interval_months: 12)
    loan.rate_bonuses.create!(name: 'Seguro de vida', kind: 'life_insurance', points: 0.6, annual_cost: 176.13)
    loan.rate_reviewer.record_due!
    account
  end

  let(:checking_account) do
    Account.create!(family: family, owner: user, name: 'Checking Account', balance: 30_000, currency: 'EUR',
                    accountable: Depository.create!)
  end

  let(:loan_id) { mortgage.id }

  path '/api/v1/loans/{loan_id}/rate_periods' do
    parameter name: :loan_id, in: :path, required: true, description: 'Loan account ID', schema: { type: :string, format: :uuid }

    post 'Add a rate period' do
      description 'Adds a rate period (tramo): a fixed rate, or an index plus a spread, from a date. Revisions now due ' \
                  'are recorded and the calculated ones from its start are recorded again; confirmed revisions are ' \
                  'never touched. Needs owner or full-control permission on the loan.'
      tags 'Loans'
      security [ { apiKeyAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        required: %w[rate_period],
        properties: {
          rate_period: {
            type: :object,
            required: %w[starts_on rate_kind review_interval_months],
            properties: {
              starts_on: { type: :string, format: :date },
              rate_kind: { type: :string, enum: %w[fixed variable] },
              base_rate: { type: :string, description: 'Fixed rate before bonuses, in percent' },
              reference_index: { type: :string, enum: %w[euribor_12m] },
              spread: { type: :string, description: 'Spread over the index, in percent' },
              review_interval_months: { type: :integer },
              floor_rate: { type: :string },
              applies_bonuses: { type: :boolean },
              lender_name: { type: :string }
            }
          }
        }
      }

      response '201', 'rate period added' do
        schema '$ref' => '#/components/schemas/LoanRatePeriod'

        let(:body) { { rate_period: { starts_on: (start >> 36).iso8601, rate_kind: 'fixed', base_rate: '2.5', review_interval_months: 12 } } }

        run_test!
      end

      response '422', 'invalid rate period' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:body) { { rate_period: { starts_on: '', rate_kind: 'variable', review_interval_months: 12 } } }

        run_test!
      end
    end
  end

  path '/api/v1/loans/{loan_id}/rate_periods/{id}' do
    parameter name: :loan_id, in: :path, required: true, description: 'Loan account ID', schema: { type: :string, format: :uuid }
    parameter name: :id, in: :path, required: true, description: 'Rate period ID', schema: { type: :string, format: :uuid }

    let(:id) { mortgage.loan.rate_periods.last.id }

    patch 'Update a rate period' do
      description 'Corrects a rate period. Its calculated revisions are recorded again from the earlier of its old ' \
                  'and new start; confirmed revisions are never touched.'
      tags 'Loans'
      security [ { apiKeyAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object, properties: { rate_period: { type: :object, description: 'Any field of the rate period' } }
      }

      response '200', 'rate period updated' do
        schema '$ref' => '#/components/schemas/LoanRatePeriod'

        let(:body) { { rate_period: { spread: '1.6' } } }

        run_test!
      end
    end

    delete 'Delete a rate period' do
      description 'Removes a rate period and records its calculated revisions again from the remaining terms.'
      tags 'Loans'
      security [ { apiKeyAuth: [] } ]

      response '204', 'rate period deleted' do
        run_test!
      end

      response '404', 'rate period not found' do
        let(:id) { SecureRandom.uuid }

        run_test!
      end
    end
  end

  path '/api/v1/loans/{loan_id}/rate_bonuses' do
    parameter name: :loan_id, in: :path, required: true, description: 'Loan account ID', schema: { type: :string, format: :uuid }

    post 'Add a rate bonus' do
      description 'Adds a bonus: points off the rate while a product is held. Only revisions not recorded yet move.'
      tags 'Loans'
      security [ { apiKeyAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        required: %w[rate_bonus],
        properties: {
          rate_bonus: {
            type: :object,
            required: %w[name points],
            properties: {
              name: { type: :string },
              kind: { type: :string, enum: Loan::RateBonus::KINDS },
              points: { type: :string },
              annual_cost: { type: :string, description: 'Yearly cost of the linked product' },
              active: { type: :boolean }
            }
          }
        }
      }

      response '201', 'bonus added' do
        schema '$ref' => '#/components/schemas/LoanRateBonus'

        let(:body) { { rate_bonus: { name: 'Cuenta nómina', kind: 'payroll', points: '0.3', annual_cost: '0' } } }

        run_test!
      end

      response '422', 'invalid bonus' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:body) { { rate_bonus: { name: '', points: '0.3' } } }

        run_test!
      end
    end
  end

  path '/api/v1/loans/{loan_id}/rate_bonuses/{id}' do
    parameter name: :loan_id, in: :path, required: true, description: 'Loan account ID', schema: { type: :string, format: :uuid }
    parameter name: :id, in: :path, required: true, description: 'Bonus ID', schema: { type: :string, format: :uuid }

    let(:id) { mortgage.loan.rate_bonuses.first.id }

    patch 'Update a rate bonus' do
      description 'Changes a bonus, for instance switching it off when its product is no longer held.'
      tags 'Loans'
      security [ { apiKeyAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object, properties: { rate_bonus: { type: :object, description: 'Any field of the bonus' } }
      }

      response '200', 'bonus updated' do
        schema '$ref' => '#/components/schemas/LoanRateBonus'

        let(:body) { { rate_bonus: { active: false } } }

        run_test!
      end
    end

    delete 'Delete a rate bonus' do
      tags 'Loans'
      security [ { apiKeyAuth: [] } ]

      response '204', 'bonus deleted' do
        run_test!
      end
    end
  end

  path '/api/v1/loans/{loan_id}/rate_revisions/{id}' do
    parameter name: :loan_id, in: :path, required: true, description: 'Loan account ID', schema: { type: :string, format: :uuid }
    parameter name: :id, in: :path, required: true, description: 'Recorded revision ID', schema: { type: :string, format: :uuid }

    let(:id) { mortgage.loan.rate_revisions.first.id }

    patch 'Confirm a rate revision' do
      description 'Brings a recorded revision in line with the lender\'s notice and marks it confirmed: ' \
                  'recalculations never touch it again.'
      tags 'Loans'
      security [ { apiKeyAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        required: %w[rate_revision],
        properties: {
          rate_revision: {
            type: :object,
            required: %w[rate],
            properties: {
              rate: { type: :string, description: 'Annual rate in percent' },
              index_value: { type: :string, description: 'Index value applied (variable revisions)' }
            }
          }
        }
      }

      response '200', 'revision confirmed' do
        schema '$ref' => '#/components/schemas/LoanRateRevision'

        let(:body) { { rate_revision: { rate: '1.5' } } }

        run_test!
      end

      response '422', 'invalid rate' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:body) { { rate_revision: { rate: '-1' } } }

        run_test!
      end
    end

    delete 'Delete a rate revision' do
      description 'Deletes a recorded revision so it is recorded again from the current terms.'
      tags 'Loans'
      security [ { apiKeyAuth: [] } ]

      response '204', 'revision deleted' do
        run_test!
      end
    end
  end

  path '/api/v1/loans/{loan_id}/rate_review' do
    parameter name: :loan_id, in: :path, required: true, description: 'Loan account ID', schema: { type: :string, format: :uuid }

    post 'Review the loan rate now' do
      description 'Records the revisions now due without waiting for the daily job. With recalculate, every calculated ' \
                  '(not confirmed) revision is recorded again from the current periods, bonuses and index values.'
      tags 'Loans'
      security [ { apiKeyAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      parameter name: :body, in: :body, required: false, schema: {
        type: :object, properties: { recalculate: { type: :boolean } }
      }

      response '200', 'revisions recorded' do
        schema type: :object, required: %w[recalculated revisions],
               properties: { recalculated: { type: :boolean }, revisions: { type: :integer, description: 'Recorded revisions' } }

        let(:body) { { recalculate: true } }

        run_test!
      end
    end
  end

  path '/api/v1/loans/{loan_id}/reference_rates' do
    parameter name: :loan_id, in: :path, required: true, description: 'Loan account ID', schema: { type: :string, format: :uuid }

    post 'Enter an index value' do
      description 'Types a monthly index value by hand (from the lender\'s notice or the official bulletin). Index ' \
                  'values are instance-wide, so only super administrators may enter them.'
      tags 'Loans'
      security [ { apiKeyAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        required: %w[reference_rate],
        properties: {
          reference_rate: {
            type: :object,
            required: %w[index_key month value],
            properties: {
              index_key: { type: :string, enum: %w[euribor_12m] },
              month: { type: :string, example: '2026-10', description: 'YYYY-MM' },
              value: { type: :string, description: 'Monthly average in percent' }
            }
          }
        }
      }

      response '201', 'index value stored' do
        schema type: :object, required: %w[index_key month value source],
               properties: { index_key: { type: :string }, month: { type: :string, format: :date }, value: { type: :string }, source: { type: :string } }

        let(:body) { { reference_rate: { index_key: 'euribor_12m', month: Date.current.prev_month.strftime('%Y-%m'), value: '2.25' } } }

        run_test!
      end

      response '422', 'invalid index value' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:body) { { reference_rate: { index_key: 'euribor_12m', month: 'octubre', value: '2.25' } } }

        run_test!
      end
    end
  end

  path '/api/v1/loans/{loan_id}/prepayments' do
    parameter name: :loan_id, in: :path, required: true, description: 'Loan account ID', schema: { type: :string, format: :uuid }

    post 'Record a prepayment' do
      description 'Records an extra repayment with the borrower\'s choice (reduce term or instalment). With a source ' \
                  'account the transfer is created too, the fee charged on the paying side; a contract-managed loan ' \
                  'requires it.'
      tags 'Loans'
      security [ { apiKeyAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        required: %w[prepayment],
        properties: {
          prepayment: {
            type: :object,
            required: %w[paid_on amount mode],
            properties: {
              paid_on: { type: :string, format: :date },
              amount: { type: :string },
              mode: { type: :string, enum: %w[reduce_term reduce_payment] },
              fee: { type: :string },
              notes: { type: :string },
              source_account_id: { type: :string, format: :uuid, description: 'One of write_options.source_accounts' }
            }
          }
        }
      }

      response '201', 'prepayment recorded' do
        schema '$ref' => '#/components/schemas/LoanPrepayment'

        let(:body) do
          { prepayment: { paid_on: Date.current.iso8601, amount: '5000', mode: 'reduce_term', fee: '0', source_account_id: checking_account.id } }
        end

        run_test!
      end

      response '422', 'invalid prepayment' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:body) { { prepayment: { paid_on: Date.current.iso8601, amount: 'mil', mode: 'reduce_term' } } }

        run_test!
      end
    end
  end

  path '/api/v1/loans/{loan_id}/prepayments/{id}' do
    parameter name: :loan_id, in: :path, required: true, description: 'Loan account ID', schema: { type: :string, format: :uuid }
    parameter name: :id, in: :path, required: true, description: 'Prepayment ID', schema: { type: :string, format: :uuid }

    delete 'Delete a prepayment' do
      description 'Removes the prepayment; on a contract-managed loan its transfer is removed too.'
      tags 'Loans'
      security [ { apiKeyAuth: [] } ]

      let(:id) { mortgage.loan.prepayments.create!(paid_on: Date.current, amount: 1000, mode: 'reduce_term', fee: 0).id }

      response '204', 'prepayment deleted' do
        run_test!
      end
    end
  end

  path '/api/v1/loans/{loan_id}/instalment_series' do
    parameter name: :loan_id, in: :path, required: true, description: 'Loan account ID', schema: { type: :string, format: :uuid }

    post 'Link the instalment series' do
      description 'Hands an Agenda transfer series to the loan (one of write_options.series_candidates), or creates it ' \
                  'from a paying account. From then on each occurrence pays the schedule\'s instalment and Agenda ' \
                  'shows it read-only.'
      tags 'Loans'
      security [ { apiKeyAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        required: %w[instalment_series],
        properties: {
          instalment_series: {
            type: :object,
            properties: {
              scheduled_payment_id: { type: :string, format: :uuid, description: 'Series to adopt' },
              source_account_id: { type: :string, format: :uuid, description: 'Account to create the series from' },
              title: { type: :string }
            }
          }
        }
      }

      response '201', 'series linked' do
        schema type: :object, required: %w[id title source_account_id amount],
               properties: {
                 id: { type: :string, format: :uuid }, title: { type: :string }, source_account_id: { type: :string, format: :uuid },
                 next_run_date: { type: :string, format: :date, nullable: true }, amount: { '$ref' => '#/components/schemas/Money' }
               }

        let(:body) { { instalment_series: { source_account_id: checking_account.id, title: 'Cuota hipoteca' } } }

        run_test!
      end

      response '422', 'nothing to link' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:body) { { instalment_series: { title: 'Cuota hipoteca' } } }

        run_test!
      end
    end
  end

  path '/api/v1/loans/{loan_id}/foreign_entries/{id}' do
    parameter name: :loan_id, in: :path, required: true, description: 'Loan account ID', schema: { type: :string, format: :uuid }
    parameter name: :id, in: :path, required: true, description: 'Entry ID from contract.foreign_entries', schema: { type: :string, format: :uuid }

    delete 'Remove a movement outside the contract' do
      description 'Deletes a movement on a contract-managed loan that its contract does not account for. The ' \
                  'contract\'s own entries (principal, posted interest, instalments, prepayments) cannot be removed.'
      tags 'Loans'
      security [ { apiKeyAuth: [] } ]

      response '404', 'not a movement outside the contract' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:id) { SecureRandom.uuid }

        run_test!
      end
    end
  end
end
