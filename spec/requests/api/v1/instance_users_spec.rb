# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'API V1 Instance users', type: :request do
  let(:family) { Family.create!(name: 'Instance Family', currency: 'EUR', locale: 'es', date_format: '%d-%m-%Y') }
  let(:user) do
    family.users.create!(email: 'instance-admin@example.com', password: 'password123', password_confirmation: 'password123', role: 'super_admin')
  end
  let(:member) do
    family.users.create!(email: 'instance-member@example.com', password: 'password123', password_confirmation: 'password123', role: 'member')
  end

  before { post '/api/v1/web_session', params: { email: user.email, password: 'password123' }, as: :json }

  path '/api/v1/instance_users' do
    get 'List the users of every family' do
      tags 'Instance users'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'
      description 'Super administrators only, Relay web session only. Families with their users and pending invitations, ' \
                  'families without users and blocked SSO identities.'
      parameter name: :role, in: :query, required: false, schema: { type: :string, enum: %w[guest member admin super_admin] }

      response '200', 'users by family' do
        schema type: :object, required: %w[families all_families unused_families sso_identity_blocks], properties: {
          families: { type: :array, items: { type: :object } },
          all_families: { type: :array, items: { type: :object } },
          unused_families: { type: :array, items: { type: :object } },
          sso_identity_blocks: { type: :array, items: { type: :object } }
        }
        run_test!
      end
    end
  end

  path '/api/v1/instance_users/{id}' do
    parameter name: :id, in: :path, type: :string, format: :uuid

    patch 'Change a role, password or family' do
      tags 'Instance users'
      security [ { webSessionAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      description 'A password change and a family change cannot be combined. The last super administrator keeps its role.'
      parameter name: :body, in: :body, required: true, schema: {
        type: :object,
        required: %w[user],
        properties: {
          user: {
            type: :object,
            properties: {
              role: { type: :string, enum: %w[guest member admin super_admin] },
              family_id: { type: :string, description: 'A family id, or "new" with new_family_name' },
              new_family_name: { type: :string },
              new_family_moniker: { type: :string, enum: %w[Family Group] },
              password: { type: :string, description: '8+ characters with upper and lower case, a number and a symbol' }
            }
          }
        }
      }

      response '200', 'updated' do
        let(:id) { member.id }
        let(:body) { { user: { role: 'admin' } } }
        run_test!
      end

      response '422', 'rejected' do
        schema '$ref' => '#/components/schemas/ErrorResponse'
        let(:id) { member.id }
        let(:body) { { user: { password: 'weak' } } }
        run_test!
      end
    end

    delete 'Remove a user permanently' do
      tags 'Instance users'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'
      description 'Needs confirmation_text equal to the confirmation returned by the deletion endpoint.'
      parameter name: :confirmation_text, in: :query, required: true, type: :string

      response '200', 'removed' do
        let(:id) { member.id }
        let(:confirmation_text) { member.email }
        run_test!
      end

      response '422', 'confirmation mismatch' do
        schema '$ref' => '#/components/schemas/ErrorResponse'
        let(:id) { member.id }
        let(:confirmation_text) { 'nope' }
        run_test!
      end
    end
  end

  path '/api/v1/instance_users/{id}/deletion' do
    parameter name: :id, in: :path, type: :string, format: :uuid

    get 'Preview a permanent removal' do
      tags 'Instance users'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'

      response '200', 'what is deleted and the text to type' do
        schema type: :object, required: %w[confirmation deletes_family], properties: {
          email: { type: :string }, deletes_family: { type: :boolean }, family_name: { type: :string, nullable: true },
          accounts_count: { type: :integer }, transactions_count: { type: :integer }, confirmation: { type: :string }
        }
        let(:id) { member.id }
        run_test!
      end
    end
  end

  path '/api/v1/instance_users/invitations/{invitation_id}' do
    parameter name: :invitation_id, in: :path, type: :string, format: :uuid

    delete 'Revoke a pending invitation' do
      tags 'Instance users'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'

      response '200', 'revoked' do
        let(:invitation_id) { family.invitations.create!(inviter: user, email: 'invitee@example.com', role: 'member').id }
        run_test!
      end
    end
  end

  path '/api/v1/instance_users/families/{family_id}/invitations' do
    parameter name: :family_id, in: :path, type: :string, format: :uuid

    delete "Revoke a family's pending invitations" do
      tags 'Instance users'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'

      response '200', 'revoked' do
        let(:family_id) { family.id }
        run_test!
      end
    end
  end

  path '/api/v1/instance_users/families/{family_id}' do
    parameter name: :family_id, in: :path, type: :string, format: :uuid

    delete 'Delete a family without users' do
      tags 'Instance users'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'

      response '200', 'deleted' do
        let(:family_id) { Family.create!(name: 'Empty', currency: 'EUR').id }
        run_test!
      end

      response '422', 'the family still has users' do
        schema '$ref' => '#/components/schemas/ErrorResponse'
        let(:family_id) { family.id }
        run_test!
      end
    end
  end

  path '/api/v1/instance_users/sso_identity_blocks/{block_id}' do
    parameter name: :block_id, in: :path, type: :string, format: :uuid

    delete 'Allow a removed SSO identity again' do
      tags 'Instance users'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'

      response '404', 'not found' do
        schema '$ref' => '#/components/schemas/ErrorResponse'
        let(:block_id) { SecureRandom.uuid }
        run_test!
      end
    end
  end
end
