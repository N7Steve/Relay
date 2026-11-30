# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'API V1 API Keys', type: :request do
  let(:family) { Family.create!(name: 'Keys Family', currency: 'EUR', locale: 'es', date_format: '%d-%m-%Y') }
  let(:user) do
    family.users.create!(email: 'keys-user@example.com', password: 'password123', password_confirmation: 'password123')
  end

  path '/api/v1/api_keys' do
    post 'Create a personal API key' do
      tags 'API keys'
      security [ { webSessionAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      description 'Relay web session only: API keys and OAuth tokens cannot create keys. The plain key is ' \
                  'returned once. List and revoke keys with the list_api_keys and revoke_api_key actions.'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        required: %w[api_key],
        properties: {
          api_key: {
            type: :object,
            required: %w[name scopes],
            properties: {
              name: { type: :string, description: 'Unique among your active keys' },
              scopes: { type: :string, enum: %w[read read_write] }
            }
          }
        }
      }

      before { post '/api/v1/web_session', params: { email: user.email, password: 'password123' }, as: :json }

      response '201', 'key created' do
        schema '$ref' => '#/components/schemas/ApiKeyCreated'
        let(:body) { { api_key: { name: 'Spreadsheet', scopes: 'read' } } }
        run_test!
      end

      response '422', 'invalid name or permission' do
        schema '$ref' => '#/components/schemas/ErrorResponse'
        let(:body) { { api_key: { name: 'Admin', scopes: 'admin' } } }
        run_test!
      end
    end
  end
end
