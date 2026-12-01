# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'API V1 Web Registration', type: :request do
  path '/api/v1/web_registration' do
    get 'Read the sign-up policy for the Relay web app' do
      tags 'Web session'
      produces 'application/json'
      description 'Public. Whether sign-ups are open, whether an invite code is needed (invite-only instance ' \
                  'without a default family, never with an invitation), whether this would be the first user ' \
                  'of the instance, and the invitation behind an invitation token.'
      parameter name: :invitation, in: :query, required: false, type: :string, description: 'Invitation token from an invitation link'

      response '200', 'sign-up policy' do
        schema type: :object, required: %w[signup_open invite_code_required first_user], properties: {
          signup_open: { type: :boolean },
          invite_code_required: { type: :boolean },
          first_user: { type: :boolean },
          invitation: {
            type: :object, nullable: true, properties: {
              email: { type: :string, format: :email },
              role: { type: :string, enum: %w[admin member guest] },
              family_name: { type: :string, nullable: true },
              inviter_name: { type: :string },
              expires_at: { type: :string, format: 'date-time' }
            }
          }
        }
        run_test!
      end
    end

    post 'Create an account from the Relay web app' do
      tags 'Web session'
      consumes 'application/json'
      produces 'application/json'
      description 'Classic sign-up policy: refused while sign-ups are closed; an invite-only instance needs an ' \
                  'invite code (consumed on success) unless it has a default family; an invitation token joins ' \
                  'its family with its role and email. Classic password requirements apply (8+ characters, upper ' \
                  'and lower case, a number and a special character). Signs the new account in with the shared ' \
                  'session cookie. Requires the X-CSRF-Token header from GET /api/v1/web_session.'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        required: %w[email password],
        properties: {
          email: { type: :string, format: :email },
          password: { type: :string },
          first_name: { type: :string },
          last_name: { type: :string },
          invite_code: { type: :string },
          invitation: { type: :string, description: 'Invitation token' }
        }
      }

      response '201', 'account created and signed in' do
        let(:body) { { email: 'web-signup@example.com', password: 'Password1!' } }
        schema '$ref' => '#/components/schemas/WebSession'
        run_test!
      end

      response '422', 'invalid account, password or invite code' do
        let(:body) { { email: 'web-weak@example.com', password: 'weak' } }
        schema '$ref' => '#/components/schemas/ErrorResponse'
        run_test!
      end
    end
  end
end
