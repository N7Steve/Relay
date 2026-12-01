# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'API V1 Web Invitations', type: :request do
  let(:family) { Family.create!(name: 'Invite Family', currency: 'EUR', locale: 'es', date_format: '%d-%m-%Y') }
  let(:admin) do
    family.users.create!(email: 'invite-admin@example.com', password: 'password123', password_confirmation: 'password123', role: 'admin')
  end
  let(:invitation) { family.invitations.create!(email: 'invited@example.com', role: 'member', inviter: admin) }

  path '/api/v1/web_invitations/{token}' do
    parameter name: :token, in: :path, type: :string, required: true, description: 'Token of the invitation link'

    get 'Read a pending invitation link' do
      tags 'Web session'
      produces 'application/json'
      description 'Public, like the classic invitation page: who invites, to which family and with which role. ' \
                  'Create the account with POST /api/v1/web_registration (invitation) or sign in with ' \
                  'POST /api/v1/web_session (invitation) to join. Accepted or expired links are not found.'

      response '200', 'pending invitation' do
        let(:token) { invitation.token }
        schema type: :object, required: %w[email role signup_open], properties: {
          email: { type: :string, format: :email },
          role: { type: :string, enum: %w[admin member guest] },
          family_name: { type: :string, nullable: true },
          moniker: { type: :string, enum: %w[Family Group] },
          inviter_name: { type: :string },
          expires_at: { type: :string, format: 'date-time' },
          signup_open: { type: :boolean }
        }
        run_test!
      end

      response '404', 'unknown, accepted or expired link' do
        let(:token) { 'unknown' }
        schema '$ref' => '#/components/schemas/ErrorResponse'
        run_test!
      end
    end
  end

  path '/api/v1/web_invitations/{token}/accept' do
    parameter name: :token, in: :path, type: :string, required: true, description: 'Token of the invitation link'

    post 'Join the family of an invitation as the signed-in person' do
      tags 'Web session'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'
      description 'Relay web session only (not while impersonating). The invitation must be for the signed-in ' \
                  'email and the person must not own accounts in another family. Answers the new session state ' \
                  'with joined_family: true.'

      response '401', 'not signed in' do
        let(:token) { invitation.token }
        schema '$ref' => '#/components/schemas/ErrorResponse'
        run_test!
      end
    end
  end
end
