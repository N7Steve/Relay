# frozen_string_literal: true

require 'swagger_helper'
require 'openssl'

RSpec.describe 'API V1 Enable Banking', type: :request do
  let(:family) { Family.create!(name: 'Bank Family', currency: 'EUR', locale: 'es', date_format: '%d-%m-%Y') }
  let(:admin) do
    family.users.create!(email: 'eb-admin@example.com', password: 'password123', password_confirmation: 'password123', role: 'admin')
  end
  let(:pem) { OpenSSL::PKey::RSA.new(2048).to_pem }

  before { post '/api/v1/web_session', params: { email: admin.email, password: 'password123' }, as: :json }

  path '/api/v1/enable_banking/connections' do
    post 'Store Enable Banking credentials for bank evidence' do
      tags 'Bank evidence'
      security [ { webSessionAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      description 'Creates an Enable Banking connection for bank evidence ingestion only. Relay web session and family admin only; secrets are never returned.'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        required: %w[country_code application_id client_certificate],
        properties: {
          name: { type: :string },
          country_code: { type: :string },
          application_id: { type: :string },
          client_certificate: { type: :string },
          sync_start_date: { type: :string, format: :date, nullable: true }
        }
      }

      response '201', 'connection created' do
        let(:body) { { name: 'Enable Banking', country_code: 'ES', application_id: 'app-id', client_certificate: pem } }
        schema type: :object, required: %w[id country_code credentials_configured session_valid], properties: {
          id: { type: :string },
          name: { type: :string, nullable: true },
          country_code: { type: :string },
          aspsp_name: { type: :string, nullable: true },
          status: { type: :string },
          credentials_configured: { type: :boolean },
          session_valid: { type: :boolean },
          sync_start_date: { type: :string, nullable: true }
        }
        run_test!
      end
    end
  end

  path '/api/v1/enable_banking/connections/{id}/aspsps' do
    parameter name: :id, in: :path, type: :string

    get 'List available banks (ASPSPs) for a country' do
      tags 'Bank evidence'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'
      description 'Returns available banks for human SCA selection in Relay web. Requires bank_sync external access and web session.'

      response '422', 'external bank sync disabled' do
        let(:id) { family.enable_banking_items.create!(name: 'EB', country_code: 'ES', application_id: 'app-id', client_certificate: pem).id }
        schema '$ref' => '#/components/schemas/ErrorResponse'
        run_test!
      end
    end
  end

  path '/api/v1/enable_banking/connections/{id}/authorize' do
    parameter name: :id, in: :path, type: :string

    post 'Start Enable Banking human OAuth authorization' do
      tags 'Bank evidence'
      security [ { webSessionAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      description 'Starts bank SCA authorization for bank evidence ingestion and returns the trusted redirect URL. Relay web session only.'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        required: %w[aspsp_name],
        properties: {
          aspsp_name: { type: :string },
          psu_type: { type: :string },
          country_code: { type: :string },
          new_connection: { type: :boolean },
          sync_start_date: { type: :string, format: :date },
          return_account_id: { type: :string },
          return_source_id: { type: :string }
        }
      }

      response '422', 'external bank sync disabled' do
        let(:id) { family.enable_banking_items.create!(name: 'EB', country_code: 'ES', application_id: 'app-id', client_certificate: pem).id }
        let(:body) { { aspsp_name: 'BBVA' } }
        schema '$ref' => '#/components/schemas/ErrorResponse'
        run_test!
      end
    end
  end

  path '/api/v1/enable_banking/connections/{id}/reauthorize' do
    parameter name: :id, in: :path, type: :string

    post 'Start Enable Banking human reauthorization' do
      tags 'Bank evidence'
      security [ { webSessionAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      description 'Renews an expired or expiring Enable Banking consent while preserving all acquired bank evidence history. Relay web session only.'
      parameter name: :body, in: :body, required: false, schema: {
        type: :object,
        properties: {
          return_account_id: { type: :string },
          return_source_id: { type: :string }
        }
      }

      response '422', 'external bank sync disabled' do
        let(:id) { family.enable_banking_items.create!(name: 'EB', country_code: 'ES', aspsp_name: 'BBVA', application_id: 'app-id', client_certificate: pem).id }
        let(:body) { {} }
        schema '$ref' => '#/components/schemas/ErrorResponse'
        run_test!
      end
    end
  end
end
