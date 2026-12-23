# frozen_string_literal: true

require 'rails_helper'

RSpec.configure do |config|
  config.openapi_root = Rails.root.join('docs', 'api').to_s
  reset_count_keys = Family::FinancialDataReset::STATUS_COUNT_KEYS.map(&:to_s)

  config.openapi_specs = {
    'openapi.yaml' => {
      openapi: '3.0.3',
      info: {
        title: 'Relay API',
        version: 'v1',
        description: 'OpenAPI documentation generated from executable request specs.'
      },
      servers: [
        {
          url: 'https://app.sure.am',
          description: 'Production'
        },
        {
          url: 'http://localhost:3000',
          description: 'Local development'
        }
      ],
      components: {
        securitySchemes: {
          apiKeyAuth: {
            type: :apiKey,
            name: 'X-Api-Key',
            in: :header,
            description: 'API key for authentication. Generate one from your account settings.'
          },
          webSessionAuth: {
            type: :apiKey,
            name: 'session_token',
            in: :cookie,
            description: 'Signed session cookie of the Relay web app (and classic Relay), set by POST /api/v1/web_session. '                          'Writes also need the X-CSRF-Token header from GET /api/v1/web_session.'
          },
          oauth2: {
            type: :oauth2,
            flows: {
              authorizationCode: {
                authorizationUrl: '/oauth/authorize',
                tokenUrl: '/oauth/token',
                scopes: {
                  read: 'Read access',
                  read_write: 'Read and write access'
                }
              }
            }
          }
        },
        schemas: {
          AndroidRelease: {
            type: :object,
            required: %w[version_code version_name application_id min_sdk size sha256 commit],
            properties: {
              version_code: { type: :integer },
              version_name: { type: :string },
              application_id: { type: :string },
              min_sdk: { type: :integer },
              size: { type: :integer, description: 'APK size in bytes' },
              sha256: { type: :string, description: 'Lowercase hexadecimal SHA-256 of the APK' },
              commit: { type: :string, description: 'Commit the APK was built from' }
            }
          },
          AndroidUpdate: {
            type: :object,
            required: %w[enabled release],
            properties: {
              enabled: { type: :boolean, description: 'Whether this server bundles an Android build' },
              release: { '$ref' => '#/components/schemas/AndroidRelease', nullable: true }
            }
          },
          AccountCapabilities: {
            type: :object,
            required: %w[read annotate write],
            properties: { read: { type: :boolean }, annotate: { type: :boolean }, write: { type: :boolean } }
          },
          ApiContext: {
            type: :object,
            required: %w[api_version user family authentication capabilities contracts],
            properties: {
              api_version: { type: :string, enum: [ 'v1' ] },
              user: {
                type: :object, required: %w[id role],
                properties: { id: { type: :string, format: :uuid }, role: { type: :string } }
              },
              family: {
                type: :object, required: %w[id currency timezone],
                properties: { id: { type: :string, format: :uuid }, currency: { type: :string }, timezone: { type: :string } }
              },
              authentication: {
                type: :object, required: %w[method scopes],
                properties: { method: { type: :string }, scopes: { type: :array, items: { type: :string } } }
              },
              capabilities: {
                type: :object, required: %w[read write manage_family read_family_operations read_family_insights preview_features mcp],
                properties: %w[read write manage_family read_family_operations read_family_insights preview_features mcp].to_h { |key| [ key, { type: :boolean } ] }
              },
              contracts: { type: :object, additionalProperties: { type: :string } }
            }
          },
          Pagination: {
            type: :object,
            required: %w[page per_page total_count total_pages],
            properties: {
              page: { type: :integer, minimum: 1 },
              per_page: { type: :integer, minimum: 1 },
              total_count: { type: :integer, minimum: 0 },
              total_pages: { type: :integer, minimum: 0 }
            }
          },
          FamilyExportFile: {
            type: :object,
            required: %w[attached],
            properties: {
              attached: { type: :boolean },
              byte_size: { type: :integer, nullable: true, minimum: 0 },
              content_type: { type: :string, nullable: true }
            }
          },
          FamilyExport: {
            type: :object,
            required: %w[id status filename downloadable file created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              status: { type: :string, enum: %w[pending processing completed failed] },
              filename: { type: :string },
              downloadable: { type: :boolean },
              download_path: { type: :string, nullable: true },
              file: { '$ref' => '#/components/schemas/FamilyExportFile' },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          FamilyExportResponse: {
            type: :object,
            required: %w[data],
            properties: {
              data: { '$ref' => '#/components/schemas/FamilyExport' }
            }
          },
          FamilyExportCollection: {
            type: :object,
            required: %w[data meta],
            properties: {
              data: {
                type: :array,
                maxItems: 100,
                items: { '$ref' => '#/components/schemas/FamilyExport' }
              },
              meta: { '$ref' => '#/components/schemas/Pagination' }
            }
          },
          WebSession: {
            type: :object,
            required: %w[authenticated csrf_token],
            description: 'Cookie session shared by the Relay web app and the classic interface. '                          'Send csrf_token as X-CSRF-Token on every write made with the session cookie.',
            properties: {
              authenticated: { type: :boolean },
              csrf_token: { type: :string },
              mfa_required: { type: :boolean },
              user: {
                type: :object,
                properties: {
                  id: { type: :string, format: :uuid },
                  email: { type: :string, format: :email },
                  first_name: { type: :string, nullable: true },
                  last_name: { type: :string, nullable: true },
                  display_name: { type: :string },
                  initials: { type: :string },
                  avatar_url: { type: :string, nullable: true, description: 'Profile picture (GET /api/v1/users/{id}/avatar, versioned) when the user has one; null shows the initials.' },
                  role: { type: :string, enum: %w[guest member admin super_admin] },
                  admin: { type: :boolean },
                  theme: { type: :string, nullable: true, enum: [ 'light', 'dark', 'relay', 'ilos', 'grafito', 'aurora', 'ocaso', 'malva', 'medianoche', 'abisal', 'boreal', 'nebulosa', nil ], description: 'Retired themes are served as their successor (system as light, papel and duna as ocaso, niebla and laguna as aurora).' },
                  locale: { type: :string, nullable: true },
                  preview_features: { type: :boolean },
                  family_manager: { type: :boolean, description: 'Super admin who manages the other members\' accounts (Family section).' },
                  show_family_accounts: { type: :boolean, description: 'Whether the Family group appears in the accounts sidebar.' },
                  impersonated: { type: :boolean }
                }
              },
              family: {
                type: :object,
                properties: {
                  id: { type: :string, format: :uuid },
                  name: { type: :string, nullable: true },
                  currency: { type: :string },
                  locale: { type: :string, nullable: true },
                  country: { type: :string, nullable: true },
                  timezone: { type: :string, nullable: true },
                  date_format: { type: :string, nullable: true }
                }
              }
            }
          },
          ErrorResponse: {
            type: :object,
            required: %w[error],
            properties: {
              error: { type: :string },
              message: { type: :string, nullable: true },
              details: {
                oneOf: [
                  { type: :array, items: { type: :string } },
                  { type: :object }
                ],
                nullable: true
              },
              errors: {
                type: :array,
                items: { type: :string },
                nullable: true,
                description: 'Validation error messages (alternative to details used by trades, valuations, etc.)'
              }
            }
          },
          ErrorResponseWithImportId: {
            type: :object,
            required: %w[error import_id],
            properties: {
              error: { type: :string },
              message: { type: :string, nullable: true },
              import_id: {
                type: :string,
                format: :uuid,
                description: 'Import ID preserved for retry or inspection after upload succeeds but publish fails'
              }
            }
          },
          MfaRequiredResponse: {
            type: :object,
            required: %w[error mfa_required],
            properties: {
              error: { type: :string },
              mfa_required: { type: :boolean }
            }
          },
          Insight: {
            type: :object,
            required: %w[id type title body priority status],
            properties: {
              id: { type: :string, format: :uuid },
              type: { type: :string },
              title: { type: :string },
              body: { type: :string },
              priority: { type: :string, enum: %w[high medium low] },
              status: { type: :string, enum: %w[active read] },
              generated_at: { type: :string, format: :'date-time', nullable: true }
            }
          },
          InsightCollection: {
            type: :object,
            required: %w[insights],
            properties: {
              insights: { type: :array, items: { '$ref' => '#/components/schemas/Insight' } }
            }
          },
          Account: {
            type: :object,
            required: %w[id name account_type],
            properties: {
              id: { type: :string, format: :uuid },
              name: { type: :string },
              account_type: { type: :string, nullable: true },
              status: { type: :string }
            }
          },
          AccountDetail: {
            type: :object,
            required: %w[id name balance balance_cents cash_balance cash_balance_cents currency classification account_type status created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              name: { type: :string },
              balance: { type: :string },
              balance_cents: { type: :integer, description: 'Signed balance in minor currency units' },
              cash_balance: { type: :string },
              cash_balance_cents: { type: :integer, description: 'Signed cash balance in minor currency units' },
              currency: { type: :string },
              classification: { type: :string },
              account_type: { type: :string, nullable: true },
              subtype: { type: :string, nullable: true },
              capabilities: { '$ref' => '#/components/schemas/AccountCapabilities' },
              status: { type: :string, enum: %w[active draft disabled pending_deletion] },
              archived: { type: :boolean, description: 'Hidden from account navigation when true' },
              household: { type: :boolean, description: 'Shared household account whose expenses members split' },
              finance_share: { type: :number, description: "Part of the balance in the requesting user's net worth: their weight in a household account they belong to, 1 otherwise" },
              shared: { type: :boolean, description: 'Shared with other family members' },
              excluded_from_net_worth: { type: :boolean, description: 'Left out of net worth and sidebar group totals (for example a mortgage)' },
              subtype_label: { type: :string, description: 'Localized short subtype label' },
              managed_portfolio: { type: :boolean, description: 'Roboadvisor or managed fund: takes value updates, contributions and withdrawals, not transactions' },
              owner: {
                type: :object, nullable: true,
                properties: { id: { type: :string, format: :uuid }, name: { type: :string } }
              },
              sparkline: {
                type: :object,
                description: 'Only with include_sparkline=true: the last 30 days of balances and their trend',
                properties: {
                  percent: { type: :number, nullable: true, description: 'Change over the period; null when it starts at zero' },
                  tone: { type: :string, enum: %w[positive negative neutral], description: 'Favourable for the account (assets up, debts down)' },
                  points: { type: :array, items: { type: :number } }
                }
              },
              institution_name: { type: :string, nullable: true },
              logo_url: { type: :string, nullable: true, description: 'HTTPS logo URL or same-origin storage path' },
              institution_domain: { type: :string, nullable: true },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' },
              details: { '$ref' => '#/components/schemas/AccountEditDetails' }
            }
          },
          AccountEditDetails: {
            type: :object,
            description: 'Only on GET /accounts/{id}: editable attributes, type-specific fields and what the account allows',
            required: %w[financial_treatment archived enable_transfer_matcher linked supports_trades managed_portfolio can_delete_holdings contract_managed accountable],
            properties: {
              notes: { type: :string, nullable: true },
              financial_treatment: { type: :string, enum: %w[included tracking outside_finances] },
              archived: { type: :boolean },
              enable_transfer_matcher: { type: :boolean },
              transfer_matcher_enabled: { type: :boolean, description: 'Automatic transfer matching is enabled for the installation' },
              draft: { type: :boolean },
              linked: { type: :boolean, description: 'Connected to a bank provider' },
              provider_name: { type: :string, nullable: true },
              syncing: { type: :boolean },
              last_synced_at: { type: :string, format: :'date-time', nullable: true },
              supports_trades: { type: :boolean },
              managed_portfolio: { type: :boolean },
              can_delete_holdings: { type: :boolean },
              contract_managed: { type: :boolean, description: 'Loan whose account only takes its contract movements' },
              mortgage_loan: { type: :boolean },
              family_managed: { type: :boolean },
              custom_logo: { type: :boolean },
              tax_treatment: { type: :string, nullable: true },
              tax_treatment_label: { type: :string, nullable: true },
              accountable: { type: :object, additionalProperties: true, description: 'Type-specific attributes (subtype, credit card, vehicle, property, investment fields)' },
              address: {
                type: :object, nullable: true, description: 'Properties only',
                properties: {
                  id: { type: :string, format: :uuid }, line1: { type: :string, nullable: true }, line2: { type: :string, nullable: true },
                  locality: { type: :string, nullable: true }, region: { type: :string, nullable: true },
                  country: { type: :string, nullable: true }, postal_code: { type: :string, nullable: true }
                }
              },
              treat_balance_as_available_credit: { type: :boolean, nullable: true, description: 'Credit cards only; null unless bank-linked' },
              my_share: {
                type: :object, nullable: true, description: "The viewer's own share when someone else owns the account",
                properties: { permission: { type: :string, enum: %w[full_control read_write read_only] }, include_in_finances: { type: :boolean } }
              }
            }
          },
          AccountCollection: {
            type: :object,
            required: %w[accounts pagination],
            properties: {
              accounts: {
                type: :array,
                items: { '$ref' => '#/components/schemas/AccountDetail' }
              },
              pagination: { '$ref' => '#/components/schemas/Pagination' }
            }
          },
          LoanSummary: {
            type: :object,
            required: %w[currency current_debt original_principal repaid_ratio principal_repaid interest_paid current_rate
                         rate_type structured_rate interest_tracking payment next_payment_date next_payment_number
                         term_months remaining_months start_date payoff_date total_cost],
            properties: {
              currency: { type: :string },
              current_debt: { '$ref' => '#/components/schemas/Money' },
              original_principal: { '$ref' => '#/components/schemas/Money' },
              repaid_ratio: { type: :number, nullable: true, description: 'Share of the original principal repaid (0-1), from the account balance' },
              principal_repaid: { '$ref' => '#/components/schemas/Money', nullable: true, description: 'Only for loans that post their interest' },
              interest_paid: { '$ref' => '#/components/schemas/Money', nullable: true, description: 'Interest posted so far; only for loans that post their interest' },
              current_rate: { type: :string, nullable: true, description: 'Annual rate in force, in percent, as a decimal string' },
              rate_type: { type: :string, nullable: true },
              structured_rate: { type: :boolean, description: 'Whether the rate comes from rate periods and revisions' },
              interest_tracking: { type: :boolean, description: 'Whether the loan posts its interest (closed contract)' },
              payment: { '$ref' => '#/components/schemas/Money', nullable: true, description: 'Next scheduled instalment' },
              next_payment_date: { type: :string, format: :date, nullable: true },
              next_payment_number: { type: :integer, nullable: true },
              term_months: { type: :integer, nullable: true },
              remaining_months: { type: :integer, nullable: true },
              start_date: { type: :string, format: :date, nullable: true },
              payoff_date: { type: :string, format: :date, nullable: true, description: 'Date of the last contractual payment' },
              total_cost: { '$ref' => '#/components/schemas/Money', nullable: true, description: 'Principal, interest and insurance over the whole term' },
              paying_account_id: { type: :string, format: :uuid, nullable: true,
                                   description: 'Account the instalment is paid from: the loan\'s Agenda series, or the latest transfer into the loan' }
            }
          },
          LoanListItem: {
            type: :object,
            required: %w[account summary],
            properties: {
              account: { '$ref' => '#/components/schemas/AccountDetail' },
              summary: { '$ref' => '#/components/schemas/LoanSummary' }
            }
          },
          LoanCollection: {
            type: :object,
            required: %w[as_of loans],
            properties: {
              as_of: { type: :string, format: :date },
              loans: { type: :array, items: { '$ref' => '#/components/schemas/LoanListItem' } }
            }
          },
          LoanRateRevision: {
            type: :object,
            required: %w[effective_on rate rate_kind status bonus_points composition],
            properties: {
              id: { type: :string, format: :uuid, nullable: true, description: 'Recorded revisions only (to confirm or delete)' },
              effective_on: { type: :string, format: :date },
              rate: { type: :string, description: 'Resulting annual rate in percent' },
              rate_kind: { type: :string, enum: %w[fixed variable] },
              status: { type: :string, enum: %w[projected pending calculated confirmed] },
              base_rate: { type: :string, nullable: true, description: 'Fixed rate before bonuses' },
              reference_index: { type: :string, nullable: true },
              reference_index_name: { type: :string, nullable: true },
              index_month: { type: :string, format: :date, nullable: true, description: 'Month the index value comes from' },
              index_value: { type: :string, nullable: true },
              spread: { type: :string, nullable: true },
              bonus_points: { type: :string },
              composition: { type: :string, description: 'How the rate is built, localized' },
              new_payment: { '$ref' => '#/components/schemas/Money', nullable: true, description: 'Next revision only: first instalment at the new rate' },
              new_payment_date: { type: :string, format: :date, nullable: true, description: 'Next revision only' }
            }
          },
          LoanRatePeriod: {
            type: :object,
            required: %w[id starts_on rate_kind review_interval_months applies_bonuses],
            properties: {
              id: { type: :string, format: :uuid },
              starts_on: { type: :string, format: :date },
              rate_kind: { type: :string, enum: %w[fixed variable] },
              base_rate: { type: :string, nullable: true },
              reference_index: { type: :string, nullable: true },
              reference_index_name: { type: :string, nullable: true },
              spread: { type: :string, nullable: true },
              floor_rate: { type: :string, nullable: true },
              review_interval_months: { type: :integer },
              applies_bonuses: { type: :boolean },
              lender_name: { type: :string, nullable: true }
            }
          },
          LoanRateBonus: {
            type: :object,
            required: %w[id name kind points active annual_cost],
            properties: {
              id: { type: :string, format: :uuid },
              name: { type: :string },
              kind: { type: :string },
              points: { type: :string },
              active: { type: :boolean },
              annual_cost: { '$ref' => '#/components/schemas/Money', nullable: true },
              annual_saving: { '$ref' => '#/components/schemas/Money', description: 'A year of the bonus on today\'s debt' },
              annual_net: { '$ref' => '#/components/schemas/Money', nullable: true, description: 'Saving net of the product cost; null without a cost' }
            }
          },
          LoanPrepayment: {
            type: :object,
            required: %w[id paid_on amount fee mode linked],
            properties: {
              id: { type: :string, format: :uuid },
              paid_on: { type: :string, format: :date },
              amount: { '$ref' => '#/components/schemas/Money' },
              fee: { '$ref' => '#/components/schemas/Money' },
              mode: { type: :string, enum: %w[reduce_payment reduce_term] },
              notes: { type: :string, nullable: true },
              linked: { type: :boolean, description: 'Whether the money reached the loan account' }
            }
          },
          LoanTermsInput: {
            type: :object,
            description: 'The terms of a loan, as the classic loan form edits them. A blank value clears the field.',
            properties: {
              subtype: { type: :string, nullable: true },
              initial_balance: { type: :string, nullable: true, description: 'Principal borrowed' },
              interest_rate: { type: :string, nullable: true, description: 'Annual rate in percent (loans without rate periods)' },
              rate_type: { type: :string, nullable: true, description: 'fixed, variable, adjustable or mixed' },
              term_months: { type: :integer, nullable: true },
              start_date: { type: :string, format: :date, nullable: true },
              down_payment: { type: :string, nullable: true },
              interest_accrual: { type: :string, enum: %w[monthly daily] },
              interest_tracking: { type: :boolean, description: 'Post interest to the account (closes the contract)' },
              insurance_rate: { type: :string, nullable: true },
              insurance_rate_type: { type: :string, nullable: true },
              rate_changes: {
                type: :array,
                description: 'Replaces the recorded rate changes of a variable loan without rate periods',
                items: {
                  type: :object,
                  required: %w[effective_date rate],
                  properties: { effective_date: { type: :string, format: :date }, rate: { type: :string } }
                }
              }
            }
          },
          LoanBalancePoint: {
            type: :object,
            required: %w[date balance],
            properties: { date: { type: :string, format: :date }, balance: { type: :number } }
          },
          LoanPayoffChart: {
            type: :object,
            required: %w[periods period chart],
            properties: {
              periods: { type: :array, items: { type: :string }, description: 'Periods the chart offers' },
              period: { type: :string },
              chart: {
                type: :object, nullable: true,
                description: 'Null when the loan has no schedule to draw',
                properties: {
                  today: { type: :string, format: :date },
                  currency: { type: :string },
                  domain_start: { type: :string, format: :date },
                  domain_end: { type: :string, format: :date },
                  actual: { type: :array, items: { '$ref' => '#/components/schemas/LoanBalancePoint' }, description: 'Recorded debt, up to today' },
                  scheduled: { type: :array, items: { '$ref' => '#/components/schemas/LoanBalancePoint' }, description: 'The original contract' },
                  projected: { type: :array, items: { '$ref' => '#/components/schemas/LoanBalancePoint' }, description: 'Where the debt of today is heading' },
                  visible: { type: :array, items: { type: :string } },
                  scheduled_payoff_date: { type: :string, format: :date, nullable: true },
                  projected_payoff_date: { type: :string, format: :date, nullable: true },
                  months_saved: { type: :integer, nullable: true },
                  interest_saved: { type: :number, nullable: true },
                  balloon: { type: :number, nullable: true }
                }
              }
            }
          },
          LoanInterestEntries: {
            type: :object,
            required: %w[currency interest_entries],
            properties: {
              currency: { type: :string },
              interest_entries: {
                type: :array,
                description: 'Interest the loan posted to its account, newest first, with how it was worked out',
                items: {
                  type: :object,
                  required: %w[id date name amount],
                  properties: {
                    id: { type: :string, format: :uuid },
                    date: { type: :string, format: :date },
                    name: { type: :string },
                    amount: { '$ref' => '#/components/schemas/Money' },
                    from: { type: :string, format: :date, nullable: true },
                    to: { type: :string, format: :date, nullable: true },
                    days: { type: :integer, nullable: true },
                    average_balance: { type: :string, nullable: true },
                    rates: {
                      type: :array,
                      items: { type: :object, properties: { from: { type: :string, format: :date }, rate: { type: :string } } }
                    },
                    accrual: { type: :string, nullable: true }
                  }
                }
              }
            }
          },
          LoanIndex: {
            type: :object,
            required: %w[key name auto_import latest history assumption],
            properties: {
              key: { type: :string, example: 'euribor_12m' },
              name: { type: :string },
              auto_import: { type: :boolean, description: 'Whether the index is downloaded automatically' },
              latest: {
                type: :object, nullable: true,
                properties: { month: { type: :string, format: :date }, value: { type: :string }, source: { type: :string } }
              },
              history: {
                type: :array,
                description: 'Monthly values, oldest first, from two years before the loan started',
                items: {
                  type: :object,
                  required: %w[month value source],
                  properties: { month: { type: :string, format: :date }, value: { type: :string }, source: { type: :string } }
                }
              },
              assumption: { type: :string, enum: %w[flat], description: 'Projections hold the latest value flat' }
            }
          },
          LoanScenarioOutcome: {
            type: :object,
            required: %w[next_payment payment_after_change remaining_interest remaining_paid costs total_cost payoff_date],
            properties: {
              next_payment: { '$ref' => '#/components/schemas/Money', nullable: true },
              payment_after_change: { '$ref' => '#/components/schemas/Money', nullable: true, description: 'First instalment after the change (or the next revision)' },
              remaining_interest: { '$ref' => '#/components/schemas/Money' },
              remaining_paid: { '$ref' => '#/components/schemas/Money', description: 'Instalments and extra repayments still to pay' },
              costs: { '$ref' => '#/components/schemas/Money', description: 'One-off costs of the change' },
              total_cost: { '$ref' => '#/components/schemas/Money' },
              payoff_date: { type: :string, format: :date, nullable: true }
            }
          },
          LoanScenario: {
            type: :object,
            required: %w[as_of currency structured inputs latest_index baseline proposal net_saving months_saved sensitivity prepayment_modes],
            properties: {
              as_of: { type: :string, format: :date },
              currency: { type: :string },
              structured: { type: :boolean },
              inputs: {
                type: :object,
                description: 'What was simulated, defaults included',
                properties: {
                  index_shift: { type: :string },
                  change_kind: { type: :string, nullable: true, enum: [ 'fixed', 'variable', nil ] },
                  change_on: { type: :string, format: :date, nullable: true },
                  change_rate: { type: :string, nullable: true },
                  change_spread: { type: :string, nullable: true },
                  change_cost: { type: :string, nullable: true },
                  keep_bonuses: { type: :boolean },
                  prepayment_amount: { type: :string, nullable: true },
                  prepayment_on: { type: :string, format: :date, nullable: true },
                  prepayment_mode: { type: :string, enum: %w[reduce_payment reduce_term] },
                  prepayment_fee: { type: :string, nullable: true }
                }
              },
              latest_index: {
                type: :object, nullable: true,
                properties: {
                  index_key: { type: :string }, name: { type: :string },
                  month: { type: :string, format: :date }, value: { type: :string }
                }
              },
              baseline: { '$ref' => '#/components/schemas/LoanScenarioOutcome' },
              proposal: { '$ref' => '#/components/schemas/LoanScenarioOutcome', nullable: true },
              net_saving: { '$ref' => '#/components/schemas/Money', nullable: true, description: 'Interest saved after costs' },
              months_saved: { type: :integer, nullable: true },
              sensitivity: {
                type: :array,
                description: 'The comparison with the index shifted -1, 0, +1 and +2 points (structured loans only)',
                items: {
                  type: :object,
                  properties: {
                    shift: { type: :string },
                    index_value: { type: :string, nullable: true },
                    baseline: { '$ref' => '#/components/schemas/LoanScenarioOutcome' },
                    proposal: { '$ref' => '#/components/schemas/LoanScenarioOutcome', nullable: true }
                  }
                }
              },
              prepayment_modes: {
                type: :array,
                description: 'With an extra repayment: the same scenario reducing the term and reducing the instalment',
                items: {
                  type: :object,
                  properties: {
                    mode: { type: :string, enum: %w[reduce_payment reduce_term] },
                    outcome: { '$ref' => '#/components/schemas/LoanScenarioOutcome' },
                    net_saving: { '$ref' => '#/components/schemas/Money', nullable: true },
                    months_saved: { type: :integer, nullable: true }
                  }
                }
              }
            }
          },
          LoanSchedulePayment: {
            type: :object,
            required: %w[number date payment principal interest prepayment ending_balance past],
            properties: {
              number: { type: :integer },
              date: { type: :string, format: :date },
              payment: { type: :string, description: 'Decimal amount in the schedule currency' },
              principal: { type: :string },
              interest: { type: :string },
              prepayment: { type: :string },
              ending_balance: { type: :string },
              rate: { type: :string, nullable: true, description: 'Annual rate the period accrued at, in percent' },
              past: { type: :boolean, description: 'Due on or before as_of' }
            }
          },
          LoanDetail: {
            type: :object,
            required: %w[as_of can_edit account summary current_instalment terms rate schedule prepayments contract],
            properties: {
              as_of: { type: :string, format: :date },
              can_edit: { type: :boolean, description: 'Owner or full control: may change the terms in Relay' },
              can_edit_index: { type: :boolean, description: 'May also type index values (super administrators only)' },
              write_options: {
                type: :object, nullable: true,
                description: 'What the forms of the loan offer; only for a user who may change the loan',
                properties: {
                  source_accounts: {
                    type: :array, description: 'Accounts money can come from (prepayments, the instalment series)',
                    items: { type: :object, properties: { id: { type: :string, format: :uuid }, name: { type: :string } } }
                  },
                  series_candidates: {
                    type: :array, description: 'Monthly Agenda transfers into the loan that could be adopted as its instalment',
                    items: {
                      type: :object,
                      properties: {
                        id: { type: :string, format: :uuid }, title: { type: :string }, account_name: { type: :string },
                        amount: { '$ref' => '#/components/schemas/Money' }, next_run_date: { type: :string, format: :date, nullable: true }
                      }
                    }
                  },
                  default_series_title: { type: :string },
                  next_payment_date: { type: :string, format: :date, nullable: true }
                }
              },
              account: { '$ref' => '#/components/schemas/AccountDetail' },
              terms: {
                type: :object,
                properties: {
                  subtype: { type: :string, nullable: true },
                  mortgage: { type: :boolean },
                  rate_type: { type: :string, nullable: true },
                  interest_accrual: { type: :string, enum: %w[monthly daily] },
                  interest_tracking: { type: :boolean },
                  contract_managed: { type: :boolean, description: 'Closed contract: the account only takes the loan\'s own movements' },
                  origination_date: { type: :string, format: :date, nullable: true },
                  maturity_date: { type: :string, format: :date, nullable: true },
                  term_months: { type: :integer, nullable: true },
                  months_elapsed: { type: :integer },
                  remaining_months: { type: :integer, nullable: true },
                  original_payoff_date: { type: :string, format: :date, nullable: true },
                  total_cost: { '$ref' => '#/components/schemas/Money', nullable: true },
                  insurance: { type: :boolean },
                  total_insurance: { '$ref' => '#/components/schemas/Money', nullable: true },
                  insurance_rate: { type: :string, nullable: true },
                  insurance_rate_type: { type: :string, nullable: true },
                  down_payment: { '$ref' => '#/components/schemas/Money', nullable: true },
                  leverage_ratio: { type: :string, nullable: true, description: 'Borrowed per unit of down payment, a decimal string' },
                  leverage_band: { type: :string, nullable: true, enum: [ 'conservative', 'moderate', 'high', nil ] },
                  initial_balance: { type: :string, nullable: true },
                  interest_rate: { type: :string, nullable: true },
                  start_date: { type: :string, format: :date, nullable: true },
                  rate_changes: {
                    type: :array,
                    description: 'Recorded rate changes of a loan without rate periods, oldest first',
                    items: { type: :object, properties: { effective_date: { type: :string, format: :date }, rate: { type: :string } } }
                  }
                }
              },
              prepayments: { type: :array, items: { '$ref' => '#/components/schemas/LoanPrepayment' } },
              contract: {
                type: :object,
                required: %w[managed series foreign_entries],
                properties: {
                  managed: { type: :boolean },
                  series: {
                    type: :object, nullable: true,
                    description: 'The Agenda series the loan owns to pay its instalment',
                    properties: {
                      title: { type: :string },
                      source_account_name: { type: :string },
                      next_run_date: { type: :string, format: :date, nullable: true },
                      next_amount: { '$ref' => '#/components/schemas/Money', nullable: true }
                    }
                  },
                  foreign_entries: {
                    type: :array,
                    description: 'Movements a managed loan\'s contract does not account for',
                    items: {
                      type: :object,
                      properties: {
                        id: { type: :string, format: :uuid },
                        date: { type: :string, format: :date },
                        name: { type: :string },
                        amount: { '$ref' => '#/components/schemas/Money' },
                        entryable_type: { type: :string }
                      }
                    }
                  }
                }
              },
              summary: { '$ref' => '#/components/schemas/LoanSummary' },
              current_instalment: {
                type: :object,
                nullable: true,
                required: %w[number date total principal interest insurance ratios],
                properties: {
                  number: { type: :integer },
                  date: { type: :string, format: :date },
                  total: { '$ref' => '#/components/schemas/Money' },
                  principal: { '$ref' => '#/components/schemas/Money' },
                  interest: { '$ref' => '#/components/schemas/Money' },
                  insurance: { '$ref' => '#/components/schemas/Money' },
                  ratios: {
                    type: :object,
                    required: %w[principal interest insurance],
                    properties: { principal: { type: :number }, interest: { type: :number }, insurance: { type: :number } }
                  }
                }
              },
              rate: {
                type: :object,
                required: %w[structured current_rate exact_interest current next_revision revisions forecast index_gap periods bonus_balance bonuses index],
                properties: {
                  structured: { type: :boolean },
                  current_rate: { type: :string, nullable: true },
                  exact_interest: { type: :boolean, description: 'Interest posted with daily accrual, as the lender computes it' },
                  current: { '$ref' => '#/components/schemas/LoanRateRevision', nullable: true },
                  next_revision: { '$ref' => '#/components/schemas/LoanRateRevision', nullable: true },
                  revisions: { type: :array, items: { '$ref' => '#/components/schemas/LoanRateRevision' } },
                  forecast: {
                    type: :array,
                    description: 'Every revision still ahead, projected with the latest index value held flat',
                    items: { '$ref' => '#/components/schemas/LoanRateRevision' }
                  },
                  index_gap: { type: :string, format: :date, nullable: true, description: 'First review date with no index value to project from' },
                  periods: { type: :array, items: { '$ref' => '#/components/schemas/LoanRatePeriod' } },
                  bonus_balance: { '$ref' => '#/components/schemas/Money', nullable: true, description: 'Debt the bonus savings are computed on' },
                  bonuses: { type: :array, items: { '$ref' => '#/components/schemas/LoanRateBonus' } },
                  index: { '$ref' => '#/components/schemas/LoanIndex', nullable: true }
                }
              },
              schedule: {
                type: :object,
                nullable: true,
                required: %w[currency re_amortising opening_payment total_interest total_paid remaining_interest payoff_date projected_payoff_date projection payments],
                properties: {
                  currency: { type: :string },
                  re_amortising: { type: :boolean },
                  opening_payment: { '$ref' => '#/components/schemas/Money' },
                  total_interest: { '$ref' => '#/components/schemas/Money' },
                  total_paid: { '$ref' => '#/components/schemas/Money' },
                  remaining_interest: { '$ref' => '#/components/schemas/Money', description: 'Interest still to pay after as_of' },
                  projection: {
                    type: :object,
                    description: 'Where today\'s balance is heading at the contractual instalments',
                    properties: {
                      applicable: { type: :boolean },
                      converged: { type: :boolean, nullable: true },
                      months_saved: { type: :integer, nullable: true },
                      interest_saved: { '$ref' => '#/components/schemas/Money', nullable: true },
                      balloon: { '$ref' => '#/components/schemas/Money', nullable: true }
                    }
                  },
                  payoff_date: { type: :string, format: :date, nullable: true },
                  projected_payoff_date: { type: :string, format: :date, nullable: true, description: 'From the current balance at the contractual instalments' },
                  payments: { type: :array, items: { '$ref' => '#/components/schemas/LoanSchedulePayment' } }
                }
              }
            }
          },
          FamilySettings: {
            type: :object,
            required: %w[id currency locale date_format month_start_day moniker default_account_sharing custom_enabled_currencies enabled_currencies created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              name: { type: :string, nullable: true },
              currency: { type: :string },
              locale: { type: :string },
              date_format: { type: :string },
              country: { type: :string, nullable: true },
              timezone: { type: :string, nullable: true },
              month_start_day: { type: :integer, minimum: 1, maximum: 28 },
              moniker: { type: :string, enum: Family::MONIKERS },
              default_account_sharing: { type: :string, enum: %w[shared private] },
              custom_enabled_currencies: { type: :boolean },
              enabled_currencies: {
                type: :array,
                items: { type: :string }
              },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          FamilyMember: {
            type: :object,
            required: %w[id name role accounts],
            properties: {
              id: { type: :string, format: :uuid },
              name: { type: :string },
              role: { type: :string, enum: %w[guest member admin super_admin] },
              accounts: { type: :array, items: { '$ref' => '#/components/schemas/AccountDetail' } }
            }
          },
          FamilyAccounts: {
            type: :object,
            required: %w[show_family_accounts members unowned_accounts],
            properties: {
              show_family_accounts: { type: :boolean, description: 'Whether the Family group appears in the accounts sidebar.' },
              members: { type: :array, items: { '$ref' => '#/components/schemas/FamilyMember' } },
              unowned_accounts: { type: :array, items: { '$ref' => '#/components/schemas/AccountDetail' } }
            }
          },
          BudgetSummary: {
            type: :object,
            required: %w[id start_date end_date name currency initialized current created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              start_date: { type: :string, format: :date },
              end_date: { type: :string, format: :date },
              name: { type: :string },
              currency: { type: :string },
              initialized: { type: :boolean },
              current: { type: :boolean },
              budgeted_spending: { type: :string, nullable: true },
              budgeted_spending_cents: { type: :integer, nullable: true },
              expected_income: { type: :string, nullable: true },
              expected_income_cents: { type: :integer, nullable: true },
              allocated_spending: { type: :string },
              allocated_spending_cents: { type: :integer },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          Budget: {
            type: :object,
            required: %w[id start_date end_date name currency initialized current created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              start_date: { type: :string, format: :date },
              end_date: { type: :string, format: :date },
              name: { type: :string },
              currency: { type: :string },
              initialized: { type: :boolean },
              current: { type: :boolean },
              budgeted_spending: { type: :string, nullable: true },
              budgeted_spending_cents: { type: :integer, nullable: true },
              expected_income: { type: :string, nullable: true },
              expected_income_cents: { type: :integer, nullable: true },
              allocated_spending: { type: :string },
              allocated_spending_cents: { type: :integer },
              actual_spending: { type: :string },
              actual_spending_cents: { type: :integer },
              actual_income: { type: :string },
              actual_income_cents: { type: :integer },
              available_to_spend: { type: :string },
              available_to_spend_cents: { type: :integer },
              available_to_allocate: { type: :string },
              available_to_allocate_cents: { type: :integer },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          BudgetCollection: {
            type: :object,
            required: %w[budgets pagination],
            properties: {
              budgets: {
                type: :array,
                items: { '$ref' => '#/components/schemas/BudgetSummary' }
              },
              pagination: { '$ref' => '#/components/schemas/Pagination' }
            }
          },
          BudgetCategorySummary: {
            type: :object,
            required: %w[id budget_id currency subcategory inherits_parent_budget rollover_enabled category created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              budget_id: { type: :string, format: :uuid },
              currency: { type: :string },
              subcategory: { type: :boolean },
              inherits_parent_budget: { type: :boolean },
              rollover_enabled: { type: :boolean },
              budgeted_spending: { type: :string },
              budgeted_spending_cents: { type: :integer },
              display_budgeted_spending: { type: :string },
              display_budgeted_spending_cents: { type: :integer },
              category: {
                type: :object,
                required: %w[id name color lucide_icon],
                properties: {
                  id: { type: :string, format: :uuid },
                  name: { type: :string },
                  color: { type: :string },
                  lucide_icon: { type: :string },
                  parent_id: { type: :string, format: :uuid, nullable: true }
                }
              },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          BudgetCategory: {
            type: :object,
            required: %w[id budget_id currency subcategory inherits_parent_budget rollover_enabled category created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              budget_id: { type: :string, format: :uuid },
              currency: { type: :string },
              subcategory: { type: :boolean },
              inherits_parent_budget: { type: :boolean },
              rollover_enabled: { type: :boolean },
              budgeted_spending: { type: :string },
              budgeted_spending_cents: { type: :integer },
              display_budgeted_spending: { type: :string },
              display_budgeted_spending_cents: { type: :integer },
              actual_spending: { type: :string },
              actual_spending_cents: { type: :integer },
              rolled_over_amount: { type: :string },
              rolled_over_amount_cents: { type: :integer },
              available_to_spend: { type: :string },
              available_to_spend_cents: { type: :integer },
              category: {
                type: :object,
                required: %w[id name color lucide_icon],
                properties: {
                  id: { type: :string, format: :uuid },
                  name: { type: :string },
                  color: { type: :string },
                  lucide_icon: { type: :string },
                  parent_id: { type: :string, format: :uuid, nullable: true }
                }
              },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          BudgetCategoryCollection: {
            type: :object,
            required: %w[budget_categories pagination],
            properties: {
              budget_categories: {
                type: :array,
                items: { '$ref' => '#/components/schemas/BudgetCategorySummary' }
              },
              pagination: { '$ref' => '#/components/schemas/Pagination' }
            }
          },
          Balance: {
            type: :object,
            required: %w[id date currency flows_factor balance balance_cents start_balance start_balance_cents end_balance end_balance_cents account created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              date: { type: :string, format: :date },
              currency: { type: :string },
              flows_factor: { type: :number, format: :float },
              balance: { type: :string },
              balance_cents: { type: :integer, description: 'Balance in currency minor units' },
              cash_balance: { type: :string, nullable: true },
              cash_balance_cents: { type: :integer, nullable: true, description: 'Cash balance in currency minor units' },
              start_cash_balance: { type: :string },
              start_cash_balance_cents: { type: :integer, description: 'Starting cash balance in currency minor units' },
              start_non_cash_balance: { type: :string },
              start_non_cash_balance_cents: { type: :integer, description: 'Starting non-cash balance in currency minor units' },
              start_balance: { type: :string },
              start_balance_cents: { type: :integer, description: 'Starting total balance in currency minor units' },
              cash_inflows: { type: :string },
              cash_inflows_cents: { type: :integer, description: 'Cash inflows in currency minor units' },
              cash_outflows: { type: :string },
              cash_outflows_cents: { type: :integer, description: 'Cash outflows in currency minor units' },
              non_cash_inflows: { type: :string },
              non_cash_inflows_cents: { type: :integer, description: 'Non-cash inflows in currency minor units' },
              non_cash_outflows: { type: :string },
              non_cash_outflows_cents: { type: :integer, description: 'Non-cash outflows in currency minor units' },
              net_market_flows: { type: :string },
              net_market_flows_cents: { type: :integer, description: 'Net market flows in currency minor units' },
              cash_adjustments: { type: :string },
              cash_adjustments_cents: { type: :integer, description: 'Cash adjustments in currency minor units' },
              non_cash_adjustments: { type: :string },
              non_cash_adjustments_cents: { type: :integer, description: 'Non-cash adjustments in currency minor units' },
              end_cash_balance: { type: :string },
              end_cash_balance_cents: { type: :integer, description: 'Ending cash balance in currency minor units' },
              end_non_cash_balance: { type: :string },
              end_non_cash_balance_cents: { type: :integer, description: 'Ending non-cash balance in currency minor units' },
              end_balance: { type: :string },
              end_balance_cents: { type: :integer, description: 'Ending total balance in currency minor units' },
              account: { '$ref' => '#/components/schemas/BalanceAccount' },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          BalanceAccount: {
            type: :object,
            required: %w[id name account_type],
            properties: {
              id: { type: :string, format: :uuid },
              name: { type: :string },
              account_type: { type: :string, nullable: true }
            }
          },
          BalanceCollection: {
            type: :object,
            required: %w[balances pagination],
            properties: {
              balances: {
                type: :array,
                items: { '$ref' => '#/components/schemas/Balance' }
              },
              pagination: { '$ref' => '#/components/schemas/Pagination' }
            }
          },
          Category: {
            type: :object,
            required: %w[id name color icon],
            properties: {
              id: { type: :string, format: :uuid },
              name: { type: :string },
              color: { type: :string },
              icon: { type: :string }
            }
          },
          CategoryParent: {
            type: :object,
            required: %w[id name],
            properties: {
              id: { type: :string, format: :uuid },
              name: { type: :string }
            }
          },
          CategoryDetail: {
            type: :object,
            required: %w[id name color icon subcategories_count created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              name: { type: :string },
              color: { type: :string },
              icon: { type: :string },
              parent: { '$ref' => '#/components/schemas/CategoryParent', nullable: true },
              subcategories_count: { type: :integer, minimum: 0 },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          CategoryCollection: {
            type: :object,
            required: %w[categories pagination],
            properties: {
              categories: {
                type: :array,
                items: { '$ref' => '#/components/schemas/CategoryDetail' }
              },
              pagination: { '$ref' => '#/components/schemas/Pagination' }
            }
          },
          CategoryCreateRequest: {
            type: :object,
            required: %w[category],
            properties: {
              category: {
                type: :object,
                required: %w[name],
                properties: {
                  name: { type: :string, description: 'Category name (required, unique within family)' },
                  color: { type: :string, description: 'Hex color code (e.g. #22c55e). Defaults to #6172F3 if omitted; subcategories inherit parent color.' },
                  icon: { type: :string, description: 'Any Lucide icon name (e.g. "coffee", "shopping-basket"); unknown names return 422. Auto-suggested from the name when omitted.' },
                  parent_id: { type: :string, format: :uuid, nullable: true, description: 'Parent category ID. Must belong to the same family. Categories support up to 2 levels of nesting.' }
                }
              }
            }
          },
          Merchant: {
            type: :object,
            required: %w[id name],
            properties: {
              id: { type: :string, format: :uuid },
              name: { type: :string },
              logo_url: { type: :string, nullable: true, description: 'HTTPS URL or a same-origin path for a custom merchant logo' }
            }
          },
          MerchantDetail: {
            type: :object,
            required: %w[id name type created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              name: { type: :string },
              type: { type: :string, enum: %w[FamilyMerchant ProviderMerchant] },
              color: { type: :string, nullable: true, description: 'Hex colour (family merchants only)' },
              website_url: { type: :string, nullable: true },
              logo_url: { type: :string, nullable: true, description: 'HTTPS URL or a same-origin path for a custom merchant logo' },
              converted: { type: :boolean, description: 'Update only: a renamed provider merchant became a family merchant' },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          MerchantWriteRequest: {
            type: :object,
            required: %w[merchant],
            properties: {
              merchant: {
                type: :object,
                properties: {
                  name: { type: :string, description: 'Required when creating. Renaming a provider merchant converts it into a family merchant.' },
                  color: { type: :string, description: 'Hex colour, e.g. #4da568 (family merchants only)' },
                  website_url: { type: :string, description: 'Used to fetch the logo when external logos are enabled' },
                  custom_logo: { type: :string, format: :binary, description: 'Multipart only: an image to use as the logo for this family' },
                  delete_custom_logo: { type: :boolean, description: 'Removes the family custom logo' }
                }
              }
            }
          },
          MergeRequest: {
            type: :object,
            required: %w[target_id source_ids],
            properties: {
              target_id: { type: :string, format: :uuid, description: 'Record that receives the transactions' },
              source_ids: { type: :array, items: { type: :string, format: :uuid }, description: 'Records merged into the target and then removed' }
            }
          },
          MergeResult: {
            type: :object,
            required: %w[merged_count target_id],
            properties: {
              merged_count: { type: :integer, minimum: 0 },
              target_id: { type: :string, format: :uuid }
            }
          },
          CategoryBootstrapResult: {
            type: :object,
            required: %w[created_count],
            properties: {
              created_count: { type: :integer, minimum: 0, description: 'Default categories that were missing and have been created' }
            }
          },
          AccountSecurity: {
            type: :object,
            required: %w[has_password mfa_enabled sso_available sso_unlinkable passkeys sso_identities],
            properties: {
              has_password: { type: :boolean },
              mfa_enabled: { type: :boolean },
              encryption_unconfigured: { type: :boolean, description: 'Active Record encryption keys are not configured on the server' },
              sso_available: { type: :boolean, description: 'The user has SSO identities or the instance offers SSO providers' },
              sso_unlinkable: { type: :boolean, description: 'False when the only identity of a passwordless user would be removed' },
              passkeys: {
                type: :array,
                items: {
                  type: :object,
                  required: %w[id nickname created_at],
                  properties: {
                    id: { type: :string, format: :uuid },
                    nickname: { type: :string },
                    created_at: { type: :string, format: :'date-time' },
                    last_used_at: { type: :string, format: :'date-time', nullable: true }
                  }
                }
              },
              sso_identities: {
                type: :array,
                items: {
                  type: :object,
                  required: %w[id provider label],
                  properties: {
                    id: { type: :string, format: :uuid },
                    provider: { type: :string },
                    label: { type: :string },
                    email: { type: :string, nullable: true },
                    last_authenticated_at: { type: :string, format: :'date-time', nullable: true }
                  }
                }
              }
            }
          },
          HostingSettings: {
            type: :object,
            required: %w[super_admin external_logos_enabled external_reference_rates_enabled brand_fetch auto_sync_enabled auto_sync_time require_email_confirmation onboarding_state families invite_codes],
            properties: {
              super_admin: { type: :boolean },
              external_logos_enabled: { type: :boolean },
              external_reference_rates_enabled: { type: :boolean },
              brand_fetch: {
                type: :object,
                description: 'Logo provider. The client id is write-only: only whether it is configured is returned.',
                properties: {
                  configured: { type: :boolean },
                  environment_override: { type: :boolean },
                  high_res_logos: { type: :boolean },
                  high_res_environment_override: { type: :boolean }
                }
              },
              auto_sync_enabled: { type: :boolean },
              auto_sync_time: { type: :string, example: '02:22' },
              auto_sync_timezone: { type: :string },
              require_email_confirmation: { type: :boolean },
              onboarding_state: { type: :string, enum: %w[open closed invite_only] },
              invite_only_default_family_id: { type: :string, nullable: true },
              families: { type: :array, items: { type: :object, properties: { id: { type: :string, format: :uuid }, name: { type: :string } } } },
              invite_codes: {
                type: :array,
                items: { type: :object, properties: { id: { type: :string, format: :uuid }, token: { type: :string }, created_at: { type: :string, format: :'date-time' } } }
              }
            }
          },
          ApiKeyCreated: {
            type: :object,
            required: %w[id name scopes key created_at],
            properties: {
              id: { type: :string, format: :uuid },
              name: { type: :string },
              scopes: { type: :array, items: { type: :string, enum: %w[read read_write] } },
              source: { type: :string },
              key: { type: :string, description: 'The plain key. Returned only in this response; store it now.' },
              created_at: { type: :string, format: :'date-time' }
            }
          },
          PendingChange: {
            type: :object,
            required: %w[id status created_at operations_count applied_count groups],
            properties: {
              id: { type: :string, format: :uuid },
              status: { type: :string, enum: %w[pending approved applying applied failed rejected] },
              created_at: { type: :string, format: :'date-time' },
              credential_name: { type: :string, nullable: true, description: 'Agent connection that proposed the changes' },
              operations_count: { type: :integer },
              applied_count: { type: :integer },
              connection_unavailable: { type: :boolean, description: 'The proposing connection is no longer available; approving applies the changes with the current permissions of the reviewer' },
              review_token: { type: :string, nullable: true, description: 'Pass to approve or reject. Expires after an hour and when the proposal changes.' },
              groups: {
                type: :array,
                items: {
                  type: :object,
                  properties: {
                    type: { type: :string },
                    action: { type: :string },
                    currency: { type: :string, nullable: true },
                    accounts: { type: :array, items: { type: :object } },
                    names: { type: :array, items: { type: :string } },
                    count: { type: :integer },
                    amount: { type: :string, nullable: true },
                    states: { type: :object, additionalProperties: { type: :integer } },
                    details: { type: :array, items: { type: :object } }
                  }
                }
              }
            }
          },
          PendingChangeDetail: {
            allOf: [
              { '$ref' => '#/components/schemas/PendingChange' },
              {
                type: :object,
                properties: {
                  failure_message: { type: :string, nullable: true, description: 'Why execution stopped, when the proposal failed' }
                },
                description: 'Each detail also carries `context`: date, amount, currency and account of the item, as labels.'
              }
            ]
          },
          MerchantImportResult: {
            type: :object,
            required: %w[imported skipped merchants],
            properties: {
              imported: { type: :integer, description: 'Number of merchants successfully created' },
              skipped: { type: :integer, description: 'Number of rows skipped (duplicates or invalid)' },
              merchants: { type: :array, items: { '$ref' => '#/components/schemas/MerchantDetail' } }
            }
          },
          Tag: {
            type: :object,
            required: %w[id name color],
            properties: {
              id: { type: :string, format: :uuid },
              name: { type: :string },
              color: { type: :string }
            }
          },
          TagDetail: {
            type: :object,
            required: %w[id name color created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              name: { type: :string },
              color: { type: :string },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          TagCollection: {
            type: :array,
            items: { '$ref' => '#/components/schemas/TagDetail' }
          },
          RuleAction: {
            type: :object,
            required: %w[id action_type created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              action_type: { type: :string },
              value: { type: :string, nullable: true },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          RuleCondition: {
            type: :object,
            required: %w[id condition_type operator sub_conditions created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              condition_type: { type: :string },
              operator: { type: :string },
              value: { type: :string, nullable: true },
              sub_conditions: {
                type: :array,
                items: { '$ref' => '#/components/schemas/RuleCondition' }
              },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          Rule: {
            type: :object,
            required: %w[id resource_type active conditions actions created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              name: { type: :string, nullable: true },
              resource_type: { type: :string, enum: %w[transaction] },
              active: { type: :boolean },
              effective_date: { type: :string, format: :date, nullable: true },
              conditions: {
                type: :array,
                items: { '$ref' => '#/components/schemas/RuleCondition' }
              },
              actions: {
                type: :array,
                items: { '$ref' => '#/components/schemas/RuleAction' }
              },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          RuleAffectedCount: {
            type: :object,
            required: %w[rule_id count],
            properties: {
              rule_id: { type: :string, format: :uuid },
              count: { type: :integer, minimum: 0, description: 'Transactions the rule would change now' }
            }
          },
          RulesAffectedCount: {
            type: :object,
            required: %w[rules_count count],
            properties: {
              rules_count: { type: :integer, minimum: 0 },
              count: { type: :integer, minimum: 0, description: 'Unique transactions all rules would change now' }
            }
          },
          RuleApplyQueued: {
            type: :object,
            required: %w[status],
            properties: {
              rule_id: { type: :string, format: :uuid },
              active: { type: :boolean },
              rules_count: { type: :integer, minimum: 0 },
              status: { type: :string, enum: %w[queued] }
            }
          },
          RulesDeleted: {
            type: :object,
            required: %w[deleted],
            properties: { deleted: { type: :integer, minimum: 0 } }
          },
          RuleResponse: {
            type: :object,
            required: %w[data],
            properties: {
              data: { '$ref' => '#/components/schemas/Rule' }
            }
          },
          RuleCollection: {
            type: :object,
            required: %w[data meta],
            properties: {
              data: {
                type: :array,
                items: { '$ref' => '#/components/schemas/Rule' }
              },
              meta: {
                type: :object,
                required: %w[current_page total_pages total_count per_page],
                properties: {
                  current_page: { type: :integer },
                  next_page: { type: :integer, nullable: true },
                  prev_page: { type: :integer, nullable: true },
                  total_pages: { type: :integer },
                  total_count: { type: :integer },
                  per_page: { type: :integer }
                }
              }
            }
          },
          RuleRun: {
            type: :object,
            required: %w[id rule_id rule_name execution_type status transactions_queued transactions_processed transactions_modified pending_jobs_count executed_at rule created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              rule_id: { type: :string, format: :uuid },
              rule_name: { type: :string, nullable: true },
              execution_type: { type: :string, enum: %w[manual scheduled] },
              status: { type: :string, enum: %w[pending success failed] },
              transactions_queued: { type: :integer, minimum: 0 },
              transactions_processed: { type: :integer, minimum: 0 },
              transactions_modified: { type: :integer, minimum: 0 },
              transactions_blocked: { type: :integer, minimum: 0, description: 'Processed but left unchanged (for example, locked attributes)' },
              pending_jobs_count: { type: :integer, minimum: 0 },
              executed_at: { type: :string, format: :'date-time' },
              error_message: { type: :string, nullable: true },
              rule: {
                type: :object,
                nullable: true,
                required: %w[id resource_type active],
                properties: {
                  id: { type: :string, format: :uuid },
                  name: { type: :string, nullable: true },
                  resource_type: { type: :string },
                  active: { type: :boolean }
                }
              },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          RuleRunResponse: {
            type: :object,
            required: %w[data],
            properties: {
              data: { '$ref' => '#/components/schemas/RuleRun' }
            }
          },
          RuleRunCollection: {
            type: :object,
            required: %w[data meta],
            properties: {
              data: {
                type: :array,
                items: { '$ref' => '#/components/schemas/RuleRun' }
              },
              meta: {
                type: :object,
                required: %w[current_page total_pages total_count per_page],
                properties: {
                  current_page: { type: :integer },
                  next_page: { type: :integer, nullable: true },
                  prev_page: { type: :integer, nullable: true },
                  total_pages: { type: :integer },
                  total_count: { type: :integer },
                  per_page: { type: :integer }
                }
              }
            }
          },
          Transfer: {
            type: :object,
            required: %w[id amount currency],
            properties: {
              id: { type: :string, format: :uuid },
              amount: { type: :string },
              currency: { type: :string },
              other_account: { '$ref' => '#/components/schemas/Account', nullable: true }
            }
          },
          Transaction: {
            type: :object,
            required: %w[id date amount currency name classification account tags created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              date: { type: :string, format: :date },
              amount: { type: :string },
              currency: { type: :string },
              name: { type: :string },
              notes: { type: :string, nullable: true },
              external_id: { type: :string, nullable: true },
              source: { type: :string, nullable: true },
              user_modified: { type: :boolean },
              kind: { type: :string, description: 'Accounting kind, e.g. standard, funds_movement, investment_contribution or investment_value_adjustment' },
              native_operation: { type: :string, nullable: true, enum: [ 'valuation', 'contribution', 'withdrawal', 'transfer', nil ],
                                  description: 'Managed-portfolio operation with a deterministic name and read-only classification' },
              investment_value_target: { type: :string, nullable: true,
                                         description: 'Managed-portfolio valuation: the total portfolio value it records (decimal string); null for other transactions and historical adjustments' },
              shared_expense: { type: :boolean },
              excluded: { type: :boolean },
              editable_fields: { type: :array, items: { type: :string, enum: %w[name date amount category_id merchant_id tag_ids notes shared_expense excluded import_protected forecast_behavior] },
                                 description: 'Fields the caller may change on this movement, considering account access, splits, paired transfers, native portfolio operations and locks (excluded, import_protected and forecast_behavior are set with the update_transaction action)' },
              deletable: { type: :boolean, description: "Whether the caller may delete it; a loan's or Agenda's movement is undone where it was made" },
              locked_by: { type: :string, nullable: true, enum: [ 'loan_contract', 'scheduled', 'household_contribution', nil ],
                           description: "Who keeps the rest closed: a contract-managed loan (its instalment, interest and prepayments, both legs), Agenda (a confirmed occurrence keeps its name and date; only its amount can be corrected) or Relay's naming of a household contribution" },
              household_contribution: { type: :boolean, description: 'Whether the movement is part of a recorded household contribution, including either leg of an Agenda transfer' },
              consolidated_through: { type: :string, format: :date, nullable: true,
                                      description: "Date of the account's reference consolidation when it covers this movement. Editing is still allowed; a relevant change then marks that consolidation as affected" },
              classification: { type: :string },
              account: { '$ref' => '#/components/schemas/Account' },
              category: { '$ref' => '#/components/schemas/Category', nullable: true },
              merchant: { '$ref' => '#/components/schemas/Merchant', nullable: true },
              tags: {
                type: :array,
                description: "Only the caller's own tags; other members' tags on the movement stay private.",
                items: { '$ref' => '#/components/schemas/Tag' }
              },
              transfer: { '$ref' => '#/components/schemas/Transfer', nullable: true },
              counterparty_owner: { '$ref' => '#/components/schemas/TransferCounterpartyOwner', nullable: true },
              counterparty_household: { type: :boolean, description: 'The other side is a household account: show the household, not a member.' },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          TransferCounterpartyOwner: {
            type: :object,
            description: "The family member behind the movement. In a household account: the contributor of a recorded contribution, " \
                         "otherwise the owner of the other side of a transfer, including the user. Elsewhere: another member who owns the " \
                         "other side of a paired transfer, e.g. a partner paying into a shared account, present even when that account is " \
                         "not accessible; null for the user's own transfers and ordinary movements.",
            required: %w[id name initials],
            properties: {
              id: { type: :string, format: :uuid },
              name: { type: :string },
              initials: { type: :string },
              avatar_key: { type: :string, nullable: true,
                            description: 'Changes when the profile picture does; download it from /api/v1/users/{id}/avatar. Null without one.' }
            }
          },
          TransactionCollection: {
            type: :object,
            required: %w[transactions pagination],
            properties: {
              transactions: {
                type: :array,
                items: { '$ref' => '#/components/schemas/Transaction' }
              },
              pagination: { '$ref' => '#/components/schemas/Pagination' }
            }
          },
          TransferTransactionSide: {
            type: :object,
            required: %w[id entry_id date amount amount_cents currency name kind account],
            properties: {
              id: { type: :string, format: :uuid },
              entry_id: { type: :string, format: :uuid },
              date: { type: :string, format: :date },
              amount: { type: :string },
              amount_cents: { type: :integer, description: 'Signed amount in currency minor units' },
              currency: { type: :string },
              name: { type: :string },
              kind: { type: :string },
              account: {
                type: :object,
                required: %w[id name account_type],
                properties: {
                  id: { type: :string, format: :uuid },
                  name: { type: :string },
                  account_type: { type: :string, nullable: true }
                }
              }
            }
          },
          TransferDecision: {
            type: :object,
            required: %w[id status date amount amount_cents currency transfer_type inflow_transaction outflow_transaction created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              status: { type: :string, enum: %w[pending confirmed] },
              date: { type: :string, format: :date },
              amount: { type: :string },
              amount_cents: { type: :integer, description: 'Absolute transfer amount in currency minor units' },
              currency: { type: :string },
              transfer_type: { type: :string, enum: %w[transfer liability_payment loan_payment] },
              notes: { type: :string, nullable: true },
              source_fee_amount: { type: :string, nullable: true, description: 'Fee charged to the source account' },
              source_fee_currency: { type: :string, nullable: true },
              destination_fee_amount: { type: :string, nullable: true, description: 'Fee deducted from the destination account' },
              destination_fee_currency: { type: :string, nullable: true },
              inflow_transaction: { '$ref' => '#/components/schemas/TransferTransactionSide' },
              outflow_transaction: { '$ref' => '#/components/schemas/TransferTransactionSide' },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          TransferDecisionCollection: {
            type: :object,
            required: %w[transfers pagination],
            properties: {
              transfers: {
                type: :array,
                items: { '$ref' => '#/components/schemas/TransferDecision' }
              },
              pagination: { '$ref' => '#/components/schemas/Pagination' }
            }
          },
          RejectedTransfer: {
            type: :object,
            required: %w[id inflow_transaction outflow_transaction created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              inflow_transaction: { '$ref' => '#/components/schemas/TransferTransactionSide' },
              outflow_transaction: { '$ref' => '#/components/schemas/TransferTransactionSide' },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          RejectedTransferCollection: {
            type: :object,
            required: %w[rejected_transfers pagination],
            properties: {
              rejected_transfers: {
                type: :array,
                items: { '$ref' => '#/components/schemas/RejectedTransfer' }
              },
              pagination: { '$ref' => '#/components/schemas/Pagination' }
            }
          },
          Valuation: {
            type: :object,
            required: %w[id date amount currency kind account created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              date: { type: :string, format: :date },
              amount: { type: :string },
              currency: { type: :string },
              notes: { type: :string, nullable: true },
              kind: { type: :string },
              account: { '$ref' => '#/components/schemas/Account' },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          ValuationCollection: {
            type: :object,
            required: %w[valuations pagination],
            properties: {
              valuations: {
                type: :array,
                items: { '$ref' => '#/components/schemas/Valuation' }
              },
              pagination: { '$ref' => '#/components/schemas/Pagination' }
            }
          },
          DeleteResponse: {
            type: :object,
            required: %w[message],
            properties: {
              message: { type: :string }
            }
          },
          TransactionResponse: {
            type: :object,
            required: %w[id date amount currency name entryable_type account],
            properties: {
              id: { type: :string, format: :uuid },
              date: { type: :string, format: :date },
              amount: { type: :string },
              currency: { type: :string },
              name: { type: :string },
              entryable_type: { type: :string },
              account: {
                type: :object,
                required: %w[id name account_type],
                properties: {
                  id: { type: :string, format: :uuid },
                  name: { type: :string },
                  account_type: { type: :string, nullable: true }
                }
              }
            }
          },
          ImportConfiguration: {
            type: :object,
            properties: {
              date_col_label: { type: :string, nullable: true },
              amount_col_label: { type: :string, nullable: true },
              name_col_label: { type: :string, nullable: true },
              category_col_label: { type: :string, nullable: true },
              tags_col_label: { type: :string, nullable: true },
              notes_col_label: { type: :string, nullable: true },
              account_col_label: { type: :string, nullable: true },
              date_format: { type: :string, nullable: true },
              number_format: { type: :string, nullable: true },
              signage_convention: { type: :string, nullable: true }
            }
          },
          ImportStats: {
            type: :object,
            required: %w[rows_count valid_rows_count invalid_rows_count mappings_count unassigned_mappings_count],
            properties: {
              rows_count: { type: :integer, minimum: 0 },
              valid_rows_count: { type: :integer, minimum: 0 },
              invalid_rows_count: { type: :integer, minimum: 0 },
              mappings_count: { type: :integer, minimum: 0 },
              unassigned_mappings_count: { type: :integer, minimum: 0 }
            }
          },
          ImportVerificationReadback: {
            type: :object,
            description: 'RelayImport/SureImport backups only. Verification covers the supported product; retired modules are discarded and reported. Legacy imports compare supported NDJSON counts against database readback. Full snapshots verify supported attributes and original attachment bytes.',
            properties: {
              scope: { type: :string, enum: %w[supported_product], description: 'Retired module data is excluded from verified recovery.' },
              discarded_record_counts: { type: :object, additionalProperties: { type: :integer, minimum: 0 }, description: 'Legacy imports only. Counts by retired record type; full snapshots report omissions in warnings.details.' },
              status: { type: :string, enum: %w[not_verified matched mismatch failed reverted] },
              checked_at: { type: :string, format: :'date-time', nullable: true },
              verified_records: { type: :integer, minimum: 0, description: 'Full snapshots only. Restored records whose attributes were verified, including the family.' },
              verified_attachments: { type: :integer, minimum: 0, description: 'Full snapshots only. Original files whose metadata and bytes were verified.' },
              warnings: { type: :array, items: { '$ref' => '#/components/schemas/BackupRestoreWarning' } },
              expected_record_counts: {
                type: :object,
                additionalProperties: { type: :integer }
              },
              before_counts: {
                type: :object,
                additionalProperties: { type: :integer }
              },
              after_counts: {
                type: :object,
                additionalProperties: { type: :integer }
              },
              actual_delta_counts: {
                type: :object,
                additionalProperties: { type: :integer }
              },
              checked_counts: {
                type: :object,
                additionalProperties: { type: :integer }
              },
              mismatches: {
                type: :object,
                additionalProperties: {
                  type: :object,
                  required: %w[expected actual],
                  properties: {
                    expected: { type: :integer },
                    actual: { type: :integer }
                  }
                }
              },
              error: { type: :string, nullable: true }
            }
          },
          ImportVerification: {
            type: :object,
            description: 'RelayImport/SureImport backups only. Captured at upload and completed after import publish.',
            required: %w[expected_record_counts readback],
            properties: {
              expected_record_counts: {
                type: :object,
                additionalProperties: { type: :integer }
              },
              readback: { '$ref' => '#/components/schemas/ImportVerificationReadback' }
            }
          },
          BackupRestoreWarning: {
            type: :object,
            required: %w[code message],
            properties: {
              code: { type: :string },
              message: { type: :string },
              details: { type: :object, additionalProperties: true }
            }
          },
          ImportPreflightContent: {
            type: :object,
            required: %w[filename content_type byte_size],
            properties: {
              filename: { type: :string },
              content_type: { type: :string },
              byte_size: { type: :integer, minimum: 0 }
            }
          },
          ImportPreflightError: {
            type: :object,
            required: %w[code message],
            properties: {
              code: { type: :string },
              message: { type: :string }
            }
          },
          ImportPreflightStats: {
            type: :object,
            required: %w[rows_count],
            properties: {
              rows_count: {
                type: :integer,
                minimum: 0,
                description: 'CSV parsed non-header rows, or nonblank Sure NDJSON lines.'
              },
              valid_rows_count: {
                type: :integer,
                minimum: 0,
                description: 'RelayImport/SureImport backups only. Valid NDJSON records.'
              },
              invalid_rows_count: {
                type: :integer,
                minimum: 0,
                description: 'RelayImport/SureImport backups only. Invalid NDJSON records. CSV malformed content returns a 422 instead.'
              },
              entity_counts: {
                type: :object,
                additionalProperties: { type: :integer },
                nullable: true
              },
              record_type_counts: {
                type: :object,
                additionalProperties: { type: :integer },
                nullable: true
              }
            }
          },
          ImportPreflight: {
            type: :object,
            required: %w[type valid content stats errors warnings],
            properties: {
              type: { type: :string, enum: Import::TYPES },
              valid: { type: :boolean },
              content: { '$ref' => '#/components/schemas/ImportPreflightContent' },
              stats: { '$ref' => '#/components/schemas/ImportPreflightStats' },
              headers: {
                type: :array,
                items: { type: :string },
                nullable: true
              },
              required_headers: {
                type: :array,
                items: { type: :string },
                nullable: true
              },
              missing_required_headers: {
                type: :array,
                items: { type: :string },
                nullable: true
              },
              errors: {
                type: :array,
                items: { '$ref' => '#/components/schemas/ImportPreflightError' }
              },
              warnings: {
                type: :array,
                items: { type: :string }
              }
            }
          },
          ImportPreflightResponse: {
            type: :object,
            required: %w[data],
            properties: {
              data: { '$ref' => '#/components/schemas/ImportPreflight' }
            }
          },
          ImportStatusSummary: {
            type: :object,
            required: %w[uploaded configured terminal],
            properties: {
              uploaded: { type: :boolean },
              configured: { type: :boolean },
              terminal: { type: :boolean }
            }
          },
          ImportStatusDetail: {
            allOf: [
              { '$ref' => '#/components/schemas/ImportStatusSummary' },
              {
                type: :object,
                required: %w[cleaned publishable revertable],
                properties: {
                  cleaned: { type: :boolean },
                  publishable: { type: :boolean },
                  revertable: { type: :boolean }
                }
              }
            ]
          },
          ImportSummary: {
            type: :object,
            required: %w[id type status created_at updated_at status_detail],
            properties: {
              id: { type: :string, format: :uuid },
              type: { type: :string, enum: Import::TYPES },
              status: { type: :string, enum: %w[pending complete importing reverting revert_failed failed] },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' },
              account_id: { type: :string, format: :uuid, nullable: true },
              rows_count: { type: :integer, minimum: 0 },
              error: { type: :string, nullable: true },
              status_detail: { '$ref' => '#/components/schemas/ImportStatusSummary' }
            }
          },
          ImportDetail: {
            type: :object,
            required: %w[id type status created_at updated_at status_detail configuration stats],
            properties: {
              id: { type: :string, format: :uuid },
              type: { type: :string, enum: Import::TYPES },
              status: { type: :string, enum: %w[pending complete importing reverting revert_failed failed] },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' },
              account_id: { type: :string, format: :uuid, nullable: true },
              error: { type: :string, nullable: true },
              status_detail: { '$ref' => '#/components/schemas/ImportStatusDetail' },
              configuration: { '$ref' => '#/components/schemas/ImportConfiguration' },
              stats: { '$ref' => '#/components/schemas/ImportStats' },
              verification: { '$ref' => '#/components/schemas/ImportVerification' }
            }
          },
          ImportCollection: {
            type: :object,
            required: %w[data meta],
            properties: {
              data: {
                type: :array,
                items: { '$ref' => '#/components/schemas/ImportSummary' }
              },
              meta: {
                type: :object,
                required: %w[current_page total_pages total_count per_page],
                properties: {
                  current_page: { type: :integer, minimum: 1 },
                  next_page: { type: :integer, nullable: true },
                  prev_page: { type: :integer, nullable: true },
                  total_pages: { type: :integer, minimum: 0 },
                  total_count: { type: :integer, minimum: 0 },
                  per_page: { type: :integer, minimum: 1 }
                }
              }
            }
          },
          ImportResponse: {
            type: :object,
            required: %w[data],
            properties: {
              data: { '$ref' => '#/components/schemas/ImportDetail' }
            }
          },
          ImportSessionChunk: {
            type: :object,
            required: %w[id sequence status rows_count summary created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              sequence: { type: :integer, minimum: 1 },
              client_chunk_id: { type: :string, nullable: true },
              status: { type: :string, enum: %w[pending importing complete failed] },
              rows_count: { type: :integer, minimum: 0 },
              summary: {
                type: :object,
                additionalProperties: {
                  type: :object,
                  additionalProperties: { type: :integer }
                }
              },
              error: {
                type: :object,
                nullable: true,
                additionalProperties: true
              },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          ImportSession: {
            type: :object,
            required: %w[id type status chunks_count summary chunks created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              type: { type: :string, enum: Import::BACKUP_TYPES },
              status: { type: :string, enum: %w[pending importing complete failed] },
              client_session_id: { type: :string, nullable: true },
              expected_chunks: { type: :integer, nullable: true, minimum: 1 },
              chunks_count: { type: :integer, minimum: 0 },
              summary: {
                type: :object,
                additionalProperties: {
                  type: :object,
                  additionalProperties: { type: :integer }
                }
              },
              error: {
                type: :object,
                nullable: true,
                additionalProperties: true
              },
              chunks: {
                type: :array,
                items: { '$ref' => '#/components/schemas/ImportSessionChunk' }
              },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          ImportSessionResponse: {
            type: :object,
            required: %w[data],
            properties: {
              data: { '$ref' => '#/components/schemas/ImportSession' }
            }
          },
          ProviderConnectionInstitution: {
            type: :object,
            required: %w[name],
            properties: {
              name: { type: :string, nullable: true },
              domain: { type: :string, nullable: true },
              url: { type: :string, nullable: true }
            }
          },
          ProviderConnectionAccounts: {
            type: :object,
            required: %w[total_count linked_count unlinked_count],
            properties: {
              total_count: { type: :integer, minimum: 0 },
              linked_count: { type: :integer, minimum: 0 },
              unlinked_count: { type: :integer, minimum: 0 }
            }
          },
          ProviderConnectionSyncLatest: {
            type: :object,
            required: %w[id status created_at],
            properties: {
              id: { type: :string, format: :uuid },
              status: { type: :string },
              created_at: { type: :string, format: :'date-time' },
              syncing_at: { type: :string, format: :'date-time', nullable: true },
              completed_at: { type: :string, format: :'date-time', nullable: true },
              failed_at: { type: :string, format: :'date-time', nullable: true },
              error: {
                type: :object,
                nullable: true,
                description: "Sanitized latest sync error summary. Null when the latest sync is not failed or stale.",
                required: %w[present],
                properties: {
                  present: { type: :boolean, description: "Always true when this object is present." },
                  message: { type: :string, nullable: true, description: "Stable sanitized error category message; raw provider error text is never exposed." }
                }
              }
            }
          },
          ProviderConnectionSync: {
            type: :object,
            required: %w[syncing],
            properties: {
              syncing: { type: :boolean },
              status_summary: { type: :string, nullable: true },
              last_synced_at: { type: :string, format: :'date-time', nullable: true },
              latest: {
                allOf: [ { '$ref' => '#/components/schemas/ProviderConnectionSyncLatest' } ],
                nullable: true
              }
            }
          },
          ProviderConnection: {
            type: :object,
            required: %w[id provider provider_type name status requires_update credentials_configured scheduled_for_deletion pending_account_setup institution accounts sync created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              provider: { type: :string },
              provider_type: { type: :string },
              name: { type: :string },
              status: { type: :string, nullable: true },
              requires_update: { type: :boolean, nullable: true, description: "False when the provider item does not expose this status." },
              credentials_configured: { type: :boolean, nullable: true, description: "False when credential readiness is unknown." },
              scheduled_for_deletion: { type: :boolean, nullable: true, description: "False when the provider item does not expose this status." },
              pending_account_setup: { type: :boolean, nullable: true, description: "False when account setup state is unknown." },
              institution: { '$ref' => '#/components/schemas/ProviderConnectionInstitution' },
              accounts: { '$ref' => '#/components/schemas/ProviderConnectionAccounts' },
              sync: { '$ref' => '#/components/schemas/ProviderConnectionSync' },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          ProviderConnectionCollection: {
            type: :object,
            required: %w[data],
            properties: {
              data: {
                type: :array,
                items: { '$ref' => '#/components/schemas/ProviderConnection' }
              }
            }
          },
          ImportRowMapping: {
            type: :object,
            required: %w[key type value create_when_empty creatable mappable],
            properties: {
              key: { type: :string, nullable: true },
              type: { type: :string },
              value: { type: :string, nullable: true },
              create_when_empty: { type: :boolean },
              creatable: { type: :boolean },
              mappable: {
                type: :object,
                nullable: true,
                properties: {
                  id: { type: :string, format: :uuid },
                  type: { type: :string },
                  name: { type: :string, nullable: true }
                }
              }
            }
          },
          ImportRowDiagnostic: {
            type: :object,
            required: %w[id row_number valid errors fields mappings],
            properties: {
              id: { type: :string, format: :uuid },
              row_number: { type: :integer, minimum: 1 },
              valid: { type: :boolean },
              errors: {
                type: :array,
                items: { type: :string }
              },
              fields: {
                type: :object,
                properties: {
                  account: { type: :string, nullable: true },
                  date: { type: :string, nullable: true },
                  qty: { type: :string, nullable: true },
                  ticker: { type: :string, nullable: true },
                  exchange_operating_mic: { type: :string, nullable: true },
                  price: { type: :string, nullable: true },
                  amount: { type: :string, nullable: true },
                  currency: { type: :string, nullable: true },
                  name: { type: :string, nullable: true },
                  category: { type: :string, nullable: true },
                  tags: { type: :string, nullable: true },
                  entity_type: { type: :string, nullable: true },
                  notes: { type: :string, nullable: true },
                  active: { type: :boolean, nullable: true },
                  effective_date: { type: :string, nullable: true },
                  conditions: { type: :string, nullable: true },
                  actions: { type: :string, nullable: true }
                }
              },
              mappings: {
                type: :object,
                properties: {
                  account: { '$ref' => '#/components/schemas/ImportRowMapping' },
                  category: { '$ref' => '#/components/schemas/ImportRowMapping' },
                  account_type: { '$ref' => '#/components/schemas/ImportRowMapping' },
                  tags: {
                    type: :array,
                    items: { '$ref' => '#/components/schemas/ImportRowMapping' }
                  }
                }
              }
            }
          },
          ImportRowDiagnosticCollection: {
            type: :object,
            required: %w[data meta],
            properties: {
              data: {
                type: :array,
                items: { '$ref' => '#/components/schemas/ImportRowDiagnostic' }
              },
              meta: {
                type: :object,
                required: %w[current_page total_pages total_count per_page],
                properties: {
                  current_page: { type: :integer, minimum: 1 },
                  next_page: { type: :integer, nullable: true },
                  prev_page: { type: :integer, nullable: true },
                  total_pages: { type: :integer, minimum: 0 },
                  total_count: { type: :integer, minimum: 0 },
                  per_page: { type: :integer, minimum: 1 }
                }
              }
            }
          },
          SyncQueued: {
            type: :object,
            required: %w[id status syncable_type syncable_id message],
            properties: {
              id: { type: :string, format: :uuid },
              status: { type: :string },
              syncable_type: { type: :string, enum: [ 'Family' ] },
              syncable_id: { type: :string, format: :uuid },
              message: { type: :string }
            }
          },
          SyncableSummary: {
            type: :object,
            required: %w[type id],
            properties: {
              type: { type: :string },
              id: { type: :string, format: :uuid },
              name: { type: :string, nullable: true }
            }
          },
          SyncErrorSummary: {
            type: :object,
            required: %w[message],
            properties: {
              message: { type: :string }
            }
          },
          SyncResource: {
            type: :object,
            required: %w[id status in_progress terminal syncable children_count created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              status: { type: :string, enum: %w[pending syncing completed failed stale] },
              in_progress: { type: :boolean },
              terminal: { type: :boolean },
              syncable: { '$ref' => '#/components/schemas/SyncableSummary' },
              parent_id: { type: :string, format: :uuid, nullable: true },
              children_count: { type: :integer, minimum: 0 },
              window_start_date: { type: :string, format: :date, nullable: true },
              window_end_date: { type: :string, format: :date, nullable: true },
              pending_at: { type: :string, format: :'date-time', nullable: true },
              syncing_at: { type: :string, format: :'date-time', nullable: true },
              completed_at: { type: :string, format: :'date-time', nullable: true },
              failed_at: { type: :string, format: :'date-time', nullable: true },
              error: { nullable: true, allOf: [ { '$ref' => '#/components/schemas/SyncErrorSummary' } ] },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          SyncResponse: {
            type: :object,
            required: %w[data],
            properties: {
              data: { nullable: true, allOf: [ { '$ref' => '#/components/schemas/SyncResource' } ] }
            }
          },
          SyncCollection: {
            type: :object,
            required: %w[data meta],
            properties: {
              data: {
                type: :array,
                maxItems: 100,
                items: { '$ref' => '#/components/schemas/SyncResource' }
              },
              meta: { '$ref' => '#/components/schemas/Pagination' }
            }
          },
          Trade: {
            type: :object,
            required: %w[id date amount currency name qty price account created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              date: { type: :string, format: :date },
              amount: { type: :string },
              currency: { type: :string },
              name: { type: :string },
              notes: { type: :string, nullable: true },
              qty: { type: :string },
              price: { type: :string },
              investment_activity_label: { type: :string, nullable: true },
              account: { '$ref' => '#/components/schemas/Account' },
              security: {
                type: :object,
                nullable: true,
                properties: {
                  id: { type: :string, format: :uuid },
                  ticker: { type: :string },
                  name: { type: :string, nullable: true }
                }
              },
              category: {
                type: :object,
                nullable: true,
                properties: {
                  id: { type: :string, format: :uuid },
                  name: { type: :string }
                }
              },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          TradeCollection: {
            type: :object,
            required: %w[trades pagination],
            properties: {
              trades: {
                type: :array,
                items: { '$ref' => '#/components/schemas/Trade' }
              },
              pagination: { '$ref' => '#/components/schemas/Pagination' }
            }
          },
          Holding: {
            type: :object,
            required: %w[id date qty price amount currency account security created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              date: { type: :string, format: :date },
              qty: { type: :string, description: 'Quantity of shares held' },
              price: { type: :string, description: 'Formatted price per share' },
              amount: { type: :string },
              currency: { type: :string },
              cost_basis_source: { type: :string, nullable: true },
              account: { '$ref' => '#/components/schemas/Account' },
              security: {
                type: :object,
                required: %w[id ticker name],
                properties: {
                  id: { type: :string, format: :uuid },
                  ticker: { type: :string },
                  name: { type: :string, nullable: true }
                }
              },
              avg_cost: { type: :string, nullable: true },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          HoldingCollection: {
            type: :object,
            required: %w[holdings pagination],
            properties: {
              holdings: {
                type: :array,
                items: { '$ref' => '#/components/schemas/Holding' }
              },
              pagination: { '$ref' => '#/components/schemas/Pagination' }
            }
          },
          Security: {
            type: :object,
            required: %w[id ticker kind offline created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              ticker: { type: :string },
              name: { type: :string, nullable: true },
              kind: { type: :string, enum: %w[standard cash] },
              country_code: { type: :string, nullable: true },
              exchange_mic: { type: :string, nullable: true },
              exchange_acronym: { type: :string, nullable: true },
              exchange_operating_mic: { type: :string, nullable: true },
              exchange_name: { type: :string, nullable: true },
              offline: { type: :boolean },
              website_url: { type: :string, nullable: true },
              logo_url: { type: :string, nullable: true },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          SecurityCollection: {
            type: :object,
            required: %w[securities pagination],
            properties: {
              securities: {
                type: :array,
                items: { '$ref' => '#/components/schemas/Security' }
              },
              pagination: { '$ref' => '#/components/schemas/Pagination' }
            }
          },
          SecurityPrice: {
            type: :object,
            required: %w[id date price price_amount currency provisional security created_at updated_at],
            properties: {
              id: { type: :string, format: :uuid },
              date: { type: :string, format: :date },
              price: { type: :string, description: 'Formatted security price' },
              price_amount: { type: :string, description: 'Exact decimal security price' },
              currency: { type: :string },
              provisional: { type: :boolean },
              security: {
                type: :object,
                required: %w[id ticker],
                properties: {
                  id: { type: :string, format: :uuid },
                  ticker: { type: :string },
                  name: { type: :string, nullable: true },
                  exchange_operating_mic: { type: :string, nullable: true }
                }
              },
              created_at: { type: :string, format: :'date-time' },
              updated_at: { type: :string, format: :'date-time' }
            }
          },
          SecurityPriceCollection: {
            type: :object,
            required: %w[security_prices pagination],
            properties: {
              security_prices: {
                type: :array,
                items: { '$ref' => '#/components/schemas/SecurityPrice' }
              },
              pagination: { '$ref' => '#/components/schemas/Pagination' }
            }
          },
          Money: {
            type: :object,
            required: %w[amount currency formatted],
            properties: {
              amount: { type: :string, description: 'Numeric amount as string' },
              currency: { type: :string, description: 'ISO 4217 currency code' },
              formatted: { type: :string, description: 'Locale-formatted money string' }
            }
          },
          FinancialPeriod: {
            type: :object, required: %w[start_date end_date],
            properties: { start_date: { type: :string, format: :date }, end_date: { type: :string, format: :date } }
          },
          SpendingPoint: {
            type: :object, required: %w[date amount],
            properties: { date: { type: :string, format: :date }, amount: { type: :string, description: 'Cumulative decimal amount in family currency' } }
          },
          CashFlowSankey: {
            type: :object, required: %w[basis income spending net_savings nodes links],
            description: 'Refunds net within each category. Parent direct amounts exclude child totals before partitioning by direction. Graph income/spending may differ from gross monthly totals; net savings agrees. Decimal strings retain FX precision. Empty flow has empty nodes and links.',
            properties: {
              basis: { type: :string, enum: [ 'net_by_category' ] },
              income: { type: :string }, spending: { type: :string }, net_savings: { type: :string },
              nodes: { type: :array, items: {
                type: :object, required: %w[id name kind value percentage category_id filter_value color],
                properties: {
                  id: { type: :string, description: 'Stable direction-prefixed category identifier or structural identifier' },
                  name: { type: :string }, kind: { type: :string, enum: %w[income expense cash_flow surplus deficit] },
                  value: { type: :string, description: 'Nonnegative decimal in envelope currency' },
                  percentage: { type: :string, description: 'Percentage of parent, or side total for root categories; structural balancing nodes use central capacity' },
                  category_id: { type: :string, format: :uuid, nullable: true },
                  filter_value: { type: :string, nullable: true, description: 'Web transaction category filter; null means no category drill-down' },
                  color: { type: :string, nullable: true, description: 'User category color; structural colors belong to the client' }
                }
              } },
              links: { type: :array, items: {
                type: :object, required: %w[source target value percentage],
                properties: {
                  source: { type: :integer, minimum: 0, description: 'Zero-based nodes index' },
                  target: { type: :integer, minimum: 0, description: 'Zero-based nodes index' },
                  value: { type: :string, description: 'Positive decimal in envelope currency' }, percentage: { type: :string }
                }
              } }
            }
          },
          CashFlowGraph: {
            type: :object, required: %w[as_of time_zone currency period sankey],
            properties: {
              as_of: { type: :string, format: :date }, time_zone: { type: :string }, currency: { type: :string },
              period: { '$ref' => '#/components/schemas/FinancialPeriod' },
              sankey: { '$ref' => '#/components/schemas/CashFlowSankey' }
            }
          },
          CashFlow: {
            type: :object,
            required: %w[month as_of time_zone currency period income spending net_savings savings_rate spending_comparison],
            properties: {
              month: { type: :string, format: :date }, as_of: { type: :string, format: :date },
              time_zone: { type: :string }, currency: { type: :string },
              period: { '$ref' => '#/components/schemas/FinancialPeriod' },
              income: { type: :string }, spending: { type: :string }, net_savings: { type: :string },
              sankey: { '$ref' => '#/components/schemas/CashFlowSankey' },
              savings_rate: { type: :string, nullable: true, description: 'Percentage points; null when income is nonpositive. May be negative.' },
              spending_comparison: {
                type: :object,
                required: %w[previous_period current_total comparison_total comparison_end_date delta current previous],
                properties: {
                  previous_period: { '$ref' => '#/components/schemas/FinancialPeriod' },
                  current_total: { type: :string }, comparison_total: { type: :string }, delta: { type: :string },
                  comparison_end_date: { type: :string, format: :date },
                  current: { type: :array, items: { '$ref' => '#/components/schemas/SpendingPoint' } },
                  previous: { type: :array, items: { '$ref' => '#/components/schemas/SpendingPoint' } }
                }
              }
            }
          },
          BalanceSheet: {
            type: :object,
            required: %w[currency net_worth assets liabilities],
            properties: {
              currency: { type: :string, description: 'Family primary currency' },
              net_worth: { '$ref' => '#/components/schemas/Money' },
              assets: { '$ref' => '#/components/schemas/Money' },
              liabilities: { '$ref' => '#/components/schemas/Money' }
            }
          },
          SuccessMessage: {
            type: :object,
            required: %w[message],
            properties: {
              message: { type: :string }
            }
          },
          ResetInitiatedResponse: {
            type: :object,
            required: %w[message status job_id family_id status_url],
            properties: {
              message: { type: :string },
              status: { type: :string, enum: %w[queued] },
              job_id: {
                type: :string,
                description: 'Informational Active Job identifier returned by the queue adapter; reset status is family-scoped, not job-scoped.'
              },
              family_id: { type: :string, format: :uuid, description: 'UUID of the family being reset.' },
              status_url: { type: :string }
            }
          },
          ResetStatusResponse: {
            type: :object,
            required: %w[status family_id reset_complete counts],
            properties: {
              status: {
                type: :string,
                enum: %w[complete data_remaining],
                description: 'Counts-based family reset status at response time.'
              },
              family_id: { type: :string, format: :uuid, description: 'UUID of the family whose reset target counts were checked.' },
              reset_complete: {
                type: :boolean,
                description: 'True when all reset target counts are zero at response time. This is a family data snapshot, not a durable per-job completion record.'
              },
              counts: {
                type: :object,
                required: reset_count_keys,
                additionalProperties: { type: :integer, minimum: 0 },
                properties: reset_count_keys.index_with { { type: :integer, minimum: 0 } }
              }
            }
          }
        }
      }
    }
  }

  config.openapi_format = :yaml
  # OpenAPI 3.0 represents nullable fields differently from JSON Schema 2020.
  normalize_daily_schema = lambda do |value|
    case value
    when Hash
      result = value.to_h { |key, item| [ key.to_s, normalize_daily_schema.call(item) ] }
      if result['type'].is_a?(Array)
        result['nullable'] = result['type'].include?('null')
        result['type'] = (result['type'] - [ 'null' ]).first
      end
      result
    when Array then value.map { |item| normalize_daily_schema.call(item) }
    else value
    end
  end
  daily_schemas = config.openapi_specs['openapi.yaml'][:components][:schemas]
  daily_schemas[:FileUploadRequest] = {
    type: :object, required: %w[file sha256 idempotency_key], additionalProperties: false,
    properties: {
      file: { type: :string, format: :binary },
      sha256: { type: :string, pattern: '^[0-9a-f]{64}$' },
      idempotency_key: { type: :string, minLength: 1, maxLength: 128 }
    }
  }
  daily_schemas[:FileUploadResult] = {
    type: :object, required: %w[upload_token filename byte_size sha256 expires_in],
    properties: {
      upload_token: { type: :string }, filename: { type: :string },
      byte_size: { type: :integer, minimum: 1, maximum: Api::FileTransfer::MAX_BYTES },
      sha256: { type: :string, pattern: '^[0-9a-f]{64}$' }, expires_in: { type: :integer, minimum: 0, maximum: 3600 }
    }
  }
  daily_schemas[:DailyOperationResult] = { type: :object, description: 'Structured domain result; collection operations include data and pagination with an explicit next_page.' }
  daily_schemas[:BankConnectionOverview] = {
    type: :object, required: %w[id linked_account_count shared_account_count total_accounts_count],
    properties: {
      id: { type: :string, format: :uuid },
      linked_account_count: { type: :integer, description: 'Accounts whose evidence is fed by this connection.' },
      shared_account_count: { type: :integer, description: 'Accounts whose readable evidence is fed by another connection in the same family.' },
      total_accounts_count: { type: :integer }
    }
  }
  daily_schemas[:BankConnectionAccount] = {
    type: :object, required: %w[id linked shared_source],
    properties: {
      id: { type: :string, format: :uuid }, linked: { type: :boolean },
      shared_source: {
        type: :object, nullable: true, required: %w[id name bank_item_id connection_name archived],
        description: 'Existing evidence maintained through a different consent for the same IBAN and currency.',
        properties: {
          id: { type: :string, format: :uuid }, name: { type: :string },
          account_name: { type: :string, nullable: true }, bank_account_name: { type: :string, nullable: true },
          bank_item_id: { type: :string, format: :uuid }, connection_name: { type: :string }, archived: { type: :boolean }
        }
      }
    }
  }
  daily_schemas[:DailyOperationPagination] = {
    type: :object, required: %w[page per_page total_count next_page],
    properties: {
      page: { type: :integer }, per_page: { type: :integer }, total_count: { type: :integer },
      next_page: { type: :integer, nullable: true }
    }
  }
  { BankConnectionList: :BankConnectionOverview, BankConnectionAccountList: :BankConnectionAccount }.each do |schema, row_schema|
    daily_schemas[schema] = {
      type: :object, required: %w[data pagination],
      properties: {
        data: { type: :array, items: { '$ref' => "#/components/schemas/#{row_schema}" } },
        pagination: { '$ref' => '#/components/schemas/DailyOperationPagination' }
      }
    }
  end
  daily_schemas[:BankEvidenceSourceDetail] = {
    type: :object,
    required: %w[id latest_balance bank_connection],
    properties: {
      id: { type: :string, format: :uuid },
      latest_balance: {
        type: :object, nullable: true, required: %w[amount currency date origin],
        properties: {
          amount: { type: :string, description: 'Signed decimal amount as reported by the bank' },
          currency: { type: :string }, date: { type: :string, format: :date, nullable: true },
          origin: { type: :string, enum: %w[batch record provider] }
        }
      },
      bank_connection: {
        type: :object, nullable: true,
        properties: {
          latest_sync: {
            type: :object, nullable: true,
            properties: {
              id: { type: :string, format: :uuid }, status: { type: :string },
              created_at: { type: :string, format: :'date-time' },
              completed_at: { type: :string, format: :'date-time', nullable: true },
              failed_at: { type: :string, format: :'date-time', nullable: true },
              failed: { type: :boolean }, error: { type: :string, nullable: true },
              stats: {
                type: :object, nullable: true, description: 'Connection outcome, overlap indicator and metrics for the requested source only.',
                properties: {
                  authorization_required: { type: :boolean, description: 'The provider or the local session expiry confirmed that consent must be renewed.' }
                }
              }
            }
          }
        }
      }
    }
  }
  Mcp::Catalog.all.each_value do |tool|
    daily_schemas["DailyInput#{tool[:name].camelize}"] = normalize_daily_schema.call(tool[:inputSchema])
  end
end
