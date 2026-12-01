# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'API V1 Web Password Reset', type: :request do
  let(:family) { Family.create!(name: 'Reset Family', currency: 'EUR', locale: 'es', date_format: '%d-%m-%Y') }
  let(:user) do
    family.users.create!(email: 'reset-user@example.com', password: 'password123', password_confirmation: 'password123')
  end

  path '/api/v1/web_password_reset' do
    get 'Read whether password resets are available' do
      tags 'Web session'
      produces 'application/json'
      description 'Public. enabled is false when local passwords are disabled (SSO only). With a token, ' \
                  'token_valid says whether the emailed link still works (15 minutes, until the password changes).'
      parameter name: :token, in: :query, required: false, type: :string

      response '200', 'availability' do
        schema type: :object, required: %w[enabled], properties: {
          enabled: { type: :boolean },
          token_valid: { type: :boolean }
        }
        run_test!
      end
    end

    post 'Email a password reset link' do
      tags 'Web session'
      consumes 'application/json'
      produces 'application/json'
      description 'Same answer whether or not the email has an account; SSO-only accounts get no email. A request ' \
                  'made from the Relay web app links to it (configured mailer host on the web port); otherwise the ' \
                  'link opens classic Relay. Requires the X-CSRF-Token header from GET /api/v1/web_session.'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object, required: %w[email], properties: { email: { type: :string, format: :email } }
      }

      response '202', 'request accepted' do
        let(:body) { { email: user.email } }
        schema type: :object, properties: { requested: { type: :boolean }, message: { type: :string } }
        run_test!
      end
    end

    patch 'Set a new password with the emailed token' do
      tags 'Web session'
      consumes 'application/json'
      produces 'application/json'
      description 'The token comes from the emailed link. Refused for SSO-only accounts and while password ' \
                  'features are disabled. Requires the X-CSRF-Token header from GET /api/v1/web_session.'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        required: %w[token password password_confirmation],
        properties: {
          token: { type: :string },
          password: { type: :string },
          password_confirmation: { type: :string }
        }
      }

      response '200', 'password changed' do
        let(:body) { { token: user.generate_token_for(:password_reset), password: 'NewPassw0rd!', password_confirmation: 'NewPassw0rd!' } }
        schema type: :object, properties: { updated: { type: :boolean }, message: { type: :string } }
        run_test!
      end

      response '422', 'invalid or expired token, or invalid password' do
        let(:body) { { token: 'forged', password: 'NewPassw0rd!', password_confirmation: 'NewPassw0rd!' } }
        schema '$ref' => '#/components/schemas/ErrorResponse'
        run_test!
      end
    end
  end
end
