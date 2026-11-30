# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'API V1 Hosting', type: :request do
  let(:family) { Family.create!(name: 'Hosting Family', currency: 'EUR', locale: 'es', date_format: '%d-%m-%Y') }
  let(:user) do
    family.users.create!(email: 'hosting-admin@example.com', password: 'password123', password_confirmation: 'password123', role: 'super_admin')
  end

  before { post '/api/v1/web_session', params: { email: user.email, password: 'password123' }, as: :json }

  path '/api/v1/hosting' do
    get 'Show self-hosting settings' do
      tags 'Hosting'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'
      description 'Administrators only; registration, default family and invite codes are added for super administrators. ' \
                  'Relay web session only.'

      response '200', 'settings' do
        schema '$ref' => '#/components/schemas/HostingSettings'
        run_test!
      end
    end

    patch 'Update self-hosting settings' do
      tags 'Hosting'
      security [ { webSessionAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      description 'Only the fields sent change. onboarding_state and invite_only_default_family_id need a super administrator. ' \
                  'An empty brand_fetch_client_id clears the stored key. A new auto_sync_time also takes the family time zone.'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        required: %w[setting],
        properties: {
          setting: {
            type: :object,
            properties: {
              onboarding_state: { type: :string, enum: %w[open closed invite_only] },
              require_email_confirmation: { type: :boolean },
              invite_only_default_family_id: { type: :string, nullable: true },
              external_logos_enabled: { type: :boolean },
              external_reference_rates_enabled: { type: :boolean },
              brand_fetch_client_id: { type: :string, description: 'Write-only' },
              brand_fetch_high_res_logos: { type: :boolean },
              auto_sync_enabled: { type: :boolean },
              auto_sync_time: { type: :string, example: '02:22' }
            }
          }
        }
      }

      response '200', 'updated' do
        schema '$ref' => '#/components/schemas/HostingSettings'
        let(:body) { { setting: { auto_sync_enabled: false } } }
        run_test!
      end

      response '422', 'invalid value' do
        schema '$ref' => '#/components/schemas/ErrorResponse'
        let(:body) { { setting: { onboarding_state: 'everyone' } } }
        run_test!
      end
    end
  end

  path '/api/v1/hosting/cache' do
    delete 'Clear the family data cache' do
      tags 'Hosting'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'

      response '202', 'queued' do
        run_test!
      end
    end
  end

  path '/api/v1/hosting/invite_codes' do
    post 'Generate an invite code' do
      tags 'Hosting'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'
      description 'Super administrators only.'

      response '201', 'generated' do
        schema '$ref' => '#/components/schemas/HostingSettings'
        run_test!
      end
    end
  end

  path '/api/v1/hosting/invite_codes/{code_id}' do
    parameter name: :code_id, in: :path, type: :string, format: :uuid

    delete 'Delete an invite code' do
      tags 'Hosting'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'

      response '200', 'deleted' do
        schema '$ref' => '#/components/schemas/HostingSettings'
        let(:code_id) { InviteCode.create!.id }
        run_test!
      end
    end
  end
end
