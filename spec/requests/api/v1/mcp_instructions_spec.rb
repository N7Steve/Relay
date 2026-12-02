# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'API V1 MCP Instructions', type: :request do
  instructions_schema = {
    type: :object,
    required: %w[instructions max_length],
    properties: {
      instructions: { type: :string, nullable: true, description: 'Custom instructions appended for this user\'s MCP clients' },
      max_length: { type: :integer, description: 'Maximum number of characters' }
    }
  }

  let(:family) { Family.create!(name: 'MCP Family', currency: 'EUR', locale: 'es', date_format: '%d-%m-%Y') }
  let(:user) do
    family.users.create!(email: 'mcp-user@example.com', password: 'password123', password_confirmation: 'password123')
  end

  before { post '/api/v1/web_session', params: { email: user.email, password: 'password123' }, as: :json }

  path '/api/v1/mcp_instructions' do
    get 'Show the custom MCP instructions' do
      tags 'Account security'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'
      description 'Text Relay appends to the installation\'s MCP instructions for the signed-in user. ' \
                  'Relay web session only: API keys and OAuth tokens cannot read or change it.'

      response '200', 'custom instructions' do
        schema instructions_schema
        run_test!
      end
    end

    patch 'Update the custom MCP instructions' do
      tags 'Account security'
      security [ { webSessionAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      description 'Saves the text trimmed; a blank one removes the instructions. Relay web session only.'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object, required: %w[instructions], properties: { instructions: { type: :string } }
      }

      response '200', 'instructions saved' do
        let(:body) { { instructions: 'Check refunds of shared expenses before classifying income.' } }
        schema instructions_schema
        run_test!
      end

      response '422', 'text over the limit' do
        let(:body) { { instructions: 'a' * (User::MCP_CUSTOM_INSTRUCTIONS_MAX_LENGTH + 1) } }
        schema '$ref' => '#/components/schemas/ErrorResponse'
        run_test!
      end
    end
  end
end
