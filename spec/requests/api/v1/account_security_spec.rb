# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'API V1 Account security', type: :request do
  let(:family) { Family.create!(name: 'Security Family', currency: 'EUR', locale: 'es', date_format: '%d-%m-%Y') }
  let(:user) do
    family.users.create!(email: 'security-user@example.com', password: 'password123', password_confirmation: 'password123', role: 'admin')
  end

  before { post '/api/v1/web_session', params: { email: user.email, password: 'password123' }, as: :json }

  path '/api/v1/account_security' do
    get 'Show how the signed-in person enters Relay' do
      tags 'Account security'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'
      description 'Password, two-step verification, passkeys and linked SSO identities. Relay web session only; ' \
                  'never returns secrets.'

      response '200', 'sign-in methods' do
        schema '$ref' => '#/components/schemas/AccountSecurity'
        run_test!
      end
    end
  end

  path '/api/v1/account_security/password' do
    patch 'Change the password' do
      tags 'Account security'
      security [ { webSessionAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      description 'Needs the current password (password_challenge), like the classic password page.'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        required: %w[user],
        properties: {
          user: {
            type: :object,
            required: %w[password_challenge password password_confirmation],
            properties: {
              password_challenge: { type: :string, description: 'Current password' },
              password: { type: :string },
              password_confirmation: { type: :string }
            }
          }
        }
      }

      response '200', 'password changed' do
        let(:body) { { user: { password_challenge: 'password123', password: 'NewPassw0rd!', password_confirmation: 'NewPassw0rd!' } } }
        run_test!
      end

      response '422', 'wrong current password or invalid new password' do
        schema '$ref' => '#/components/schemas/ErrorResponse'
        let(:body) { { user: { password_challenge: 'wrong', password: 'NewPassw0rd!', password_confirmation: 'NewPassw0rd!' } } }
        run_test!
      end
    end
  end

  path '/api/v1/account_security/mfa/setup' do
    post 'Start two-step verification enrolment' do
      tags 'Account security'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'
      description 'Creates (or reuses) the pending TOTP secret and returns it with its QR code so it can be added ' \
                  'to an authenticator app. Not available once two-step verification is enabled.'

      response '200', 'pending secret' do
        schema type: :object, required: %w[secret provisioning_uri qr_svg], properties: {
          secret: { type: :string }, provisioning_uri: { type: :string }, qr_svg: { type: :string, description: 'Standalone SVG' }
        }
        run_test!
      end
    end
  end

  path '/api/v1/account_security/mfa' do
    post 'Enable two-step verification' do
      tags 'Account security'
      security [ { webSessionAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      description 'Confirms enrolment with a code from the app and returns the backup codes once. A wrong code ' \
                  'discards the pending secret (restart: true); a replayed code keeps it.'
      parameter name: :body, in: :body, required: true, schema: { type: :object, required: %w[code], properties: { code: { type: :string } } }

      response '200', 'enabled' do
        schema type: :object, required: %w[enabled backup_codes], properties: {
          enabled: { type: :boolean }, backup_codes: { type: :array, items: { type: :string } }
        }
        let(:body) do
          user.setup_mfa!
          { code: ROTP::TOTP.new(user.otp_secret).now }
        end
        run_test!
      end

      response '422', 'invalid code' do
        schema type: :object, required: %w[error message restart], properties: {
          error: { type: :string }, message: { type: :string }, restart: { type: :boolean }
        }
        let(:body) do
          user.setup_mfa!
          { code: '000000' }
        end
        run_test!
      end
    end

    delete 'Disable two-step verification' do
      tags 'Account security'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'
      description 'Also removes the passkeys, which need two-step verification.'

      response '200', 'disabled' do
        schema '$ref' => '#/components/schemas/AccountSecurity'
        run_test!
      end
    end
  end

  path '/api/v1/account_security/passkeys/{passkey_id}' do
    parameter name: :passkey_id, in: :path, type: :string, format: :uuid

    delete 'Remove a passkey' do
      tags 'Account security'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'

      response '200', 'removed' do
        schema '$ref' => '#/components/schemas/AccountSecurity'
        let(:passkey_id) { user.webauthn_credentials.create!(nickname: 'Laptop', credential_id: 'docs-cred', public_key: 'key', sign_count: 0).id }
        run_test!
      end

      response '404', 'not found' do
        schema '$ref' => '#/components/schemas/ErrorResponse'
        let(:passkey_id) { SecureRandom.uuid }
        run_test!
      end
    end
  end

  path '/api/v1/account_security/sso_identities/{identity_id}' do
    parameter name: :identity_id, in: :path, type: :string, format: :uuid

    delete 'Unlink an SSO identity' do
      tags 'Account security'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'
      description 'The last identity of a user without a password cannot be unlinked.'

      response '200', 'unlinked' do
        schema '$ref' => '#/components/schemas/AccountSecurity'
        let(:identity_id) { user.oidc_identities.create!(provider: 'openid_connect', uid: 'docs-uid', info: { email: user.email }).id }
        run_test!
      end
    end
  end
end
