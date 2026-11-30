# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'API V1 Family Accounts', type: :request do
  let(:family) do
    Family.create!(
      name: 'API Family',
      currency: 'USD',
      locale: 'en',
      date_format: '%m-%d-%Y',
      country: 'US',
      timezone: 'America/New_York',
      month_start_day: 1
    )
  end

  let(:user) do
    family.users.create!(
      email: 'api-manager@example.com',
      password: 'password123',
      password_confirmation: 'password123',
      role: :super_admin
    )
  end

  let!(:member) do
    family.users.create!(
      email: 'api-member@example.com',
      first_name: 'Ana',
      password: 'password123',
      password_confirmation: 'password123',
      role: :member
    ).tap do |member|
      family.accounts.create!(name: 'Ana Checking', owner: member, balance: 250, currency: 'USD', accountable: Depository.new)
    end
  end

  let(:api_key) do
    key = ApiKey.generate_secure_key
    ApiKey.create!(
      user: user,
      name: 'API Docs Key',
      key: key,
      display_key: key,
      scopes: %w[read_write],
      source: 'web'
    )
  end

  let(:'X-Api-Key') { api_key.plain_key }

  path '/api/v1/family_accounts' do
    get 'Retrieve the family section' do
      description 'For a family manager (super admin): the other family members with their role and the accounts they own, plus accounts without an owner. These accounts are managed from the Family section and never join the manager\'s own finances.'
      tags 'Family Accounts'
      security [ { apiKeyAuth: [] } ]
      produces 'application/json'

      response '200', 'family accounts retrieved' do
        schema '$ref' => '#/components/schemas/FamilyAccounts'

        run_test!
      end

      response '401', 'unauthorized' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:'X-Api-Key') { nil }

        run_test!
      end

      response '403', 'not a family manager' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        before { user.update!(role: :admin) }

        run_test!
      end
    end

    patch 'Show or hide the family group in the sidebar' do
      description 'Stores the family manager\'s preference for the Family group in the accounts sidebar.'
      tags 'Family Accounts'
      security [ { apiKeyAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        required: %w[show_family_accounts],
        properties: { show_family_accounts: { type: :boolean } }
      }

      response '200', 'preference saved' do
        schema '$ref' => '#/components/schemas/FamilyAccounts'

        let(:body) { { show_family_accounts: false } }

        run_test!
      end

      response '422', 'invalid value' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:body) { { show_family_accounts: 'sometimes' } }

        run_test!
      end
    end
  end
end
