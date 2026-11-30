# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'API V1 Categories', type: :request do
  let(:family) do
    Family.create!(
      name: 'API Family',
      currency: 'USD',
      locale: 'en',
      date_format: '%m-%d-%Y'
    )
  end

  let(:user) do
    family.users.create!(
      email: 'api-user@example.com',
      role: 'admin',
      password: 'password123',
      password_confirmation: 'password123'
    )
  end

  let(:api_key) do
    key = ApiKey.generate_secure_key
    ApiKey.create!(
      user: user,
      name: 'API Docs Key',
      key: key,
      scopes: %w[read_write],
      source: 'web'
    )
  end

  let(:'X-Api-Key') { api_key.plain_key }

  let!(:parent_category) do
    family.categories.create!(
      name: 'Food & Drink',
      color: '#f97316',
      lucide_icon: 'utensils'
    )
  end

  let!(:subcategory) do
    family.categories.create!(
      name: 'Restaurants',
      color: '#f97316',
      lucide_icon: 'utensils',
      parent: parent_category
    )
  end

  let!(:income_category) do
    family.categories.create!(
      name: 'Salary',
      color: '#22c55e',
      lucide_icon: 'circle-dollar-sign'
    )
  end

  path '/api/v1/categories' do
    get 'List categories' do
      tags 'Categories'
      security [ { apiKeyAuth: [] } ]
      produces 'application/json'
      parameter name: :page, in: :query, type: :integer, required: false,
                description: 'Page number (default: 1)'
      parameter name: :per_page, in: :query, type: :integer, required: false,
                description: 'Items per page (default: 25, max: 100)'
      parameter name: :roots_only, in: :query, required: false,
                description: 'Return only root categories (no parent)',
                schema: { type: :boolean }
      parameter name: :parent_id, in: :query, required: false,
                description: 'Filter by parent category ID',
                schema: { type: :string, format: :uuid }

      response '200', 'categories listed' do
        schema '$ref' => '#/components/schemas/CategoryCollection'

        run_test!
      end

      response '200', 'root categories only' do
        schema '$ref' => '#/components/schemas/CategoryCollection'

        let(:roots_only) { true }

        run_test!
      end

      response '200', 'categories filtered by parent' do
        schema '$ref' => '#/components/schemas/CategoryCollection'

        let(:parent_id) { parent_category.id }

        run_test!
      end
    end

    post 'Create category' do
      description 'Requires a family administrator. Members may read and select existing global categories.'
      tags 'Categories'
      security [ { apiKeyAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      parameter name: :body, in: :body, required: true, schema: {
        '$ref' => '#/components/schemas/CategoryCreateRequest'
      }

      response '403', 'family administrator required' do
        schema '$ref' => '#/components/schemas/ErrorResponse'
        let(:body) { { category: { name: 'Member category' } } }
        before { user.update!(role: 'member') }
        run_test!
      end

      response '201', 'category created' do
        schema '$ref' => '#/components/schemas/CategoryDetail'

        let(:body) do
          {
            category: {
              name: 'Imported / Coffee',
              color: '#22c55e',
              icon: 'coffee'
            }
          }
        end

        run_test!
      end

      response '201', 'subcategory created with parent' do
        schema '$ref' => '#/components/schemas/CategoryDetail'

        let(:body) do
          {
            category: {
              name: 'Imported / Espresso',
              color: '#22c55e',
              icon: 'coffee',
              parent_id: parent_category.id
            }
          }
        end

        run_test!
      end

      response '422', 'validation error - duplicate name' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:body) { { category: { name: parent_category.name } } }

        run_test!
      end

      response '403', 'forbidden - requires a family administrator and read_write scope' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:read_only_api_key) do
          key = ApiKey.generate_secure_key
          ApiKey.create!(
            user: user,
            name: 'API Docs Read Key',
            key: key,
            scopes: %w[read],
            source: 'mobile'
          )
        end
        let(:'X-Api-Key') { read_only_api_key.plain_key }
        let(:body) { { category: { name: 'Anything' } } }

        run_test!
      end

      response '400', 'bad request - missing category payload' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:body) { {} }

        run_test!
      end

      response '401', 'unauthorized - missing api key' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:'X-Api-Key') { nil }
        let(:body) { { category: { name: 'Anything' } } }

        run_test!
      end
    end
  end

  path '/api/v1/categories/{id}' do
    parameter name: :id, in: :path, type: :string, required: true, description: 'Category ID'

    get 'Retrieve a category' do
      tags 'Categories'
      security [ { apiKeyAuth: [] } ]
      produces 'application/json'

      let(:id) { parent_category.id }

      response '200', 'category retrieved' do
        schema '$ref' => '#/components/schemas/CategoryDetail'

        run_test!
      end

      response '200', 'subcategory retrieved with parent' do
        schema '$ref' => '#/components/schemas/CategoryDetail'

        let(:id) { subcategory.id }

        run_test!
      end

      response '404', 'category not found' do
        schema '$ref' => '#/components/schemas/ErrorResponse'

        let(:id) { SecureRandom.uuid }

        run_test!
      end
    end

    patch 'Update a category' do
      description 'Requires a family administrator. Same fields as creation; parent_id must be another root ' \
                  'category of the family, or empty to make it a root.'
      tags 'Categories'
      security [ { apiKeyAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      parameter name: :body, in: :body, required: true, schema: { '$ref' => '#/components/schemas/CategoryCreateRequest' }

      let(:id) { income_category.id }

      response '200', 'category updated' do
        schema '$ref' => '#/components/schemas/CategoryDetail'
        let(:body) { { category: { name: 'Payroll', color: '#4da568', icon: 'briefcase' } } }
        run_test!
      end

      response '422', 'invalid parent' do
        schema '$ref' => '#/components/schemas/ErrorResponse'
        let(:body) { { category: { parent_id: SecureRandom.uuid } } }
        run_test!
      end
    end

    delete 'Delete a category' do
      description 'Requires a family administrator. Transactions and scheduled payments move to replacement_id, ' \
                  'or become uncategorized when it is omitted.'
      tags 'Categories'
      security [ { apiKeyAuth: [] } ]
      produces 'application/json'
      parameter name: :replacement_id, in: :query, required: false, schema: { type: :string, format: :uuid },
                description: 'Category that receives the transactions'

      let(:id) { income_category.id }

      response '204', 'category deleted' do
        let(:replacement_id) { parent_category.id }
        run_test!
      end

      response '422', 'invalid replacement' do
        schema '$ref' => '#/components/schemas/ErrorResponse'
        let(:replacement_id) { income_category.id }
        run_test!
      end
    end
  end

  path '/api/v1/categories/merge' do
    post 'Merge categories' do
      description 'Requires a family administrator. Moves transactions, budget lines and subcategories of the ' \
                  'sources into the target, then deletes the sources.'
      tags 'Categories'
      security [ { apiKeyAuth: [] } ]
      consumes 'application/json'
      produces 'application/json'
      parameter name: :body, in: :body, required: true, schema: { '$ref' => '#/components/schemas/MergeRequest' }

      response '200', 'categories merged' do
        schema '$ref' => '#/components/schemas/MergeResult'
        let(:body) { { target_id: parent_category.id, source_ids: [ income_category.id ] } }
        run_test!
      end

      response '422', 'invalid merge' do
        schema '$ref' => '#/components/schemas/ErrorResponse'
        let(:body) { { target_id: parent_category.id, source_ids: [ parent_category.id ] } }
        run_test!
      end
    end
  end

  path '/api/v1/categories/bootstrap' do
    post 'Restore default categories' do
      description 'Requires a family administrator. Creates the default categories that are missing; existing ones are kept.'
      tags 'Categories'
      security [ { apiKeyAuth: [] } ]
      produces 'application/json'

      response '200', 'defaults restored' do
        schema '$ref' => '#/components/schemas/CategoryBootstrapResult'
        run_test!
      end
    end
  end
end
