# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'API V1 Pending changes', type: :request do
  let(:family) { Family.create!(name: 'Review Family', currency: 'EUR', locale: 'es', date_format: '%d-%m-%Y') }
  let(:user) do
    family.users.create!(email: 'review-user@example.com', password: 'password123', password_confirmation: 'password123')
  end
  let(:agent_key) do
    ApiKey.create!(user: user, name: 'Agent', key: ApiKey.generate_secure_key, scopes: %w[read_write], source: 'mobile')
  end
  let(:change_set) do
    access = Api::Access.new(user: user, scopes: agent_key.scopes, credential: agent_key)
    receipt = Mcp::ChangeSet.stage!(access: access, name: 'create_tag', arguments: { name: 'Proposed', idempotency_key: 'docs-review' })
    Mcp::ChangeSet.find(receipt[:change_set_id])
  end

  before do
    allow(Mcp::Configuration).to receive(:enabled?).and_return(true)
    change_set
    post '/api/v1/web_session', params: { email: user.email, password: 'password123' }, as: :json
  end

  path '/api/v1/pending_changes' do
    get 'List proposals waiting for review' do
      tags 'Pending changes'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'
      description 'Changes an MCP agent proposed, newest first (up to 50), with a review summary. Relay web session only.'

      response '200', 'proposals listed' do
        schema type: :object, required: %w[data],
               properties: { data: { type: :array, items: { '$ref' => '#/components/schemas/PendingChange' } } }
        run_test!
      end
    end
  end

  path '/api/v1/pending_changes/{id}' do
    parameter name: :id, in: :path, type: :string, required: true

    get 'Show a proposal with its full change detail' do
      tags 'Pending changes'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'
      description 'One proposal for review: each operation with its current and proposed values (read now, not a history), '                   'its context and the failure message when execution stopped. Relay web session only.'

      response '200', 'proposal shown' do
        schema '$ref' => '#/components/schemas/PendingChangeDetail'
        let(:id) { change_set.id }
        run_test!
      end

      response '404', 'proposal not found' do
        schema '$ref' => '#/components/schemas/ErrorResponse'
        let(:id) { SecureRandom.uuid }
        run_test!
      end
    end
  end

  path '/api/v1/pending_changes/{id}/approve' do
    parameter name: :id, in: :path, type: :string, required: true
    let(:id) { change_set.id }

    post 'Approve a proposal' do
      tags 'Pending changes'
      security [ { webSessionAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      description 'Relay web session only; the proposing agent cannot approve its own changes. Applies in the background.'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object, required: %w[review_token], properties: { review_token: { type: :string } }
      }

      response '200', 'proposal approved' do
        schema '$ref' => '#/components/schemas/PendingChange'
        let(:body) { { review_token: change_set.review_token } }
        run_test!
      end

      response '422', 'stale review' do
        schema '$ref' => '#/components/schemas/ErrorResponse'
        let(:body) { { review_token: 'stale' } }
        run_test!
      end
    end
  end

  path '/api/v1/pending_changes/{id}/reject' do
    parameter name: :id, in: :path, type: :string, required: true
    let(:id) { change_set.id }

    post 'Reject a proposal' do
      tags 'Pending changes'
      security [ { webSessionAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      description 'Relay web session only. Pending or failed proposals can be rejected.'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object, required: %w[review_token], properties: { review_token: { type: :string } }
      }

      response '200', 'proposal rejected' do
        schema '$ref' => '#/components/schemas/PendingChange'
        let(:body) { { review_token: change_set.review_token } }
        run_test!
      end
    end
  end
end
