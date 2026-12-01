# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'API V1 Email Change', type: :request do
  email_change_schema = {
    type: :object,
    required: %w[email confirmation_required],
    properties: {
      email: { type: :string, format: :email },
      unconfirmed_email: { type: :string, format: :email, nullable: true, description: 'New address waiting for confirmation' },
      confirmation_required: { type: :boolean },
      confirmation_sent: { type: :boolean },
      message: { type: :string }
    }
  }

  let(:family) { Family.create!(name: 'Email Family', currency: 'EUR', locale: 'es', date_format: '%d-%m-%Y') }
  let(:user) do
    family.users.create!(email: 'email-user@example.com', password: 'password123', password_confirmation: 'password123')
  end

  before { post '/api/v1/web_session', params: { email: user.email, password: 'password123' }, as: :json }

  path '/api/v1/email_change' do
    get 'Show the sign-in email and any pending change' do
      tags 'Account security'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'
      description 'Relay web session only.'

      response '200', 'email state' do
        schema email_change_schema
        run_test!
      end
    end

    post 'Change the sign-in email' do
      tags 'Account security'
      security [ { webSessionAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      description 'Classic flow: when the instance requires email confirmation the new address stays in ' \
                  'unconfirmed_email until the emailed link (/email_confirmation/new) is opened; otherwise it ' \
                  'changes at once. Answers email, unconfirmed_email, confirmation_required, confirmation_sent ' \
                  'and message. Relay web session only.'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object, required: %w[email], properties: { email: { type: :string, format: :email } }
      }

      response '200', 'change started or applied' do
        let(:body) { { email: 'email-user-new@example.com' } }
        schema email_change_schema
        run_test!
      end

      response '422', 'invalid, unchanged or unavailable address' do
        let(:body) { { email: 'not-an-email' } }
        schema '$ref' => '#/components/schemas/ErrorResponse'
        run_test!
      end
    end
  end

  path '/api/v1/email_change/resend' do
    post 'Send the confirmation email again' do
      tags 'Account security'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'
      description 'Only while a change is pending. Relay web session only.'

      response '422', 'no pending change' do
        schema '$ref' => '#/components/schemas/ErrorResponse'
        run_test!
      end
    end
  end
end
