# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'API V1 Family Members', type: :request do
  let(:family) { Family.create!(name: 'Members Family', currency: 'EUR', locale: 'es', date_format: '%d-%m-%Y') }
  let(:admin) do
    family.users.create!(email: 'members-admin@example.com', password: 'password123', password_confirmation: 'password123', role: 'admin')
  end
  let(:member) do
    family.users.create!(email: 'members-member@example.com', password: 'password123', password_confirmation: 'password123', role: 'member')
  end

  before { post '/api/v1/web_session', params: { email: admin.email, password: 'password123' }, as: :json }

  path '/api/v1/family_members/{id}' do
    parameter name: :id, in: :path, type: :string, required: true, description: 'Member (user) ID'

    delete 'Remove a member from the family' do
      tags 'Family Settings'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'
      description "Classic member removal: family administrators only, never themselves, never a member who " \
                  "still owns accounts in another family. Also removes the member's invitation to this family. " \
                  'Relay web session only.'

      response '200', 'member removed' do
        let(:id) { member.id }
        schema type: :object, properties: { removed: { type: :boolean }, id: { type: :string, format: :uuid }, message: { type: :string } }
        run_test!
      end

      response '422', 'the administrator themselves, or a member with accounts in another family' do
        let(:id) { admin.id }
        schema '$ref' => '#/components/schemas/ErrorResponse'
        run_test!
      end
    end
  end
end
