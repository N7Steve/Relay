# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'API V1 Help', type: :request do
  let(:family) { Family.create!(name: 'Help Family', currency: 'EUR', locale: 'es', date_format: '%d-%m-%Y') }
  let(:user) do
    family.users.create!(email: 'help-user@example.com', password: 'password123', password_confirmation: 'password123')
  end

  before { post '/api/v1/web_session', params: { email: user.email, password: 'password123' }, as: :json }

  path '/api/v1/help/guide' do
    get 'Getting-started guide' do
      tags 'Help'
      security [ { webSessionAuth: [] }, { apiKeyAuth: [] } ]
      produces 'application/json'
      description 'The onboarding guide rendered to HTML. Images point at the server assets.'

      response '200', 'guide' do
        schema type: :object, required: %w[html], properties: { html: { type: :string } }
        run_test!
      end
    end
  end

  path '/api/v1/help/changelog' do
    get 'Latest release notes' do
      tags 'Help'
      security [ { webSessionAuth: [] }, { apiKeyAuth: [] } ]
      produces 'application/json'
      description 'From GitHub, cached by the server. available is false when they cannot be fetched.'

      before do
        allow_any_instance_of(Provider::Github).to receive(:fetch_latest_release_notes).and_return(
          { name: 'v1.0.0', username: 'relay', avatar: nil, published_at: Time.zone.parse('2026-11-01'), body: '<p>Notes</p>' }
        )
      end

      response '200', 'release notes' do
        schema type: :object, required: %w[available url], properties: {
          available: { type: :boolean }, name: { type: :string }, username: { type: :string }, avatar: { type: :string, nullable: true },
          published_at: { type: :string, format: :'date-time' }, body_html: { type: :string }, url: { type: :string }
        }
        run_test!
      end
    end
  end
end
