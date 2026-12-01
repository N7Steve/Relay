# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'API V1 Web Session', type: :request do
  let(:family) { Family.create!(name: 'Web Family', currency: 'EUR', locale: 'es', date_format: '%d-%m-%Y') }
  let(:user) do
    family.users.create!(email: 'web-user@example.com', password: 'password123', password_confirmation: 'password123')
  end

  path '/api/v1/web_session' do
    get 'Read the browser session used by the Relay web app' do
      tags 'Web session'
      produces 'application/json'
      description 'Always answers 200. Returns the CSRF token for the session cookie and, when signed in ' \
                  '(here or in classic Relay), the user and family. Responses are private and not cacheable. ' \
                  'user.avatar_url links the profile picture when there is one (null shows the initials); ' \
                  'user.theme is always a current theme, retired ones are served as their successor.'

      response '200', 'session state' do
        schema '$ref' => '#/components/schemas/WebSession'
        run_test!
      end
    end

    post 'Sign in the Relay web app with email and password' do
      tags 'Web session'
      consumes 'application/json'
      produces 'application/json'
      description 'Follows the classic local-login policy and sets the shared session cookie. When the user ' \
                  'has MFA enabled, answers authenticated: false and mfa_required: true; finish with ' \
                  'POST /api/v1/web_session/mfa. Requires the X-CSRF-Token header from GET /api/v1/web_session.'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        properties: {
          email: { type: :string, format: :email },
          password: { type: :string },
          invitation: { type: :string, description: 'Invitation link token: once signed in (also after MFA) the user joins its family when the email matches; the answer then has joined_family: true' }
        },
        required: %w[email password]
      }

      response '200', 'signed in, or the MFA step is required' do
        let(:body) { { email: user.email, password: 'password123' } }
        schema '$ref' => '#/components/schemas/WebSession'
        run_test!
      end

      response '401', 'invalid credentials' do
        let(:body) { { email: user.email, password: 'wrong' } }
        schema '$ref' => '#/components/schemas/ErrorResponse'
        run_test!
      end
    end

    delete 'Sign out the shared browser session' do
      tags 'Web session'
      produces 'application/json'
      description 'Ends the session of the cookie for both the Relay web app and classic Relay. ' \
                  'API keys and OAuth tokens cannot use this endpoint.'

      response '401', 'no session cookie' do
        schema '$ref' => '#/components/schemas/ErrorResponse'
        run_test!
      end
    end
  end

  path '/api/v1/web_session/mfa' do
    post 'Finish signing in with an MFA code' do
      tags 'Web session'
      consumes 'application/json'
      produces 'application/json'
      description 'Accepts a TOTP or backup code for the user whose password was just verified.'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        properties: { code: { type: :string } },
        required: %w[code]
      }

      response '422', 'no password step pending' do
        let(:body) { { code: '123456' } }
        schema '$ref' => '#/components/schemas/ErrorResponse'
        run_test!
      end
    end
  end
end
