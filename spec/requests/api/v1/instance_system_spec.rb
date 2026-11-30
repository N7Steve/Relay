# frozen_string_literal: true

require 'swagger_helper'

RSpec.describe 'API V1 Instance system', type: :request do
  let(:family) { Family.create!(name: 'System Family', currency: 'EUR', locale: 'es', date_format: '%d-%m-%Y') }
  let(:user) do
    family.users.create!(email: 'system-admin@example.com', password: 'password123', password_confirmation: 'password123', role: 'super_admin')
  end

  before { post '/api/v1/web_session', params: { email: user.email, password: 'password123' }, as: :json }

  path '/api/v1/instance_system/health' do
    get 'Background worker health' do
      tags 'Instance system'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'
      description 'Super administrators only, Relay web session only. Always read fresh from Sidekiq.'

      response '200', 'health' do
        schema type: :object, required: %w[healthy queues], properties: {
          healthy: { type: :boolean },
          reason: { type: :string, nullable: true, enum: [ nil, 'redis_unreachable', 'no_worker_processes', 'stale_heartbeat', 'queue_backed_up' ] },
          processes_count: { type: :integer }, last_heartbeat_at: { type: :string, format: :'date-time', nullable: true },
          max_queue_latency: { type: :number }, enqueued_count: { type: :integer }, failed_count: { type: :integer },
          processed_count: { type: :integer }, retry_count: { type: :integer },
          queues: { type: :array, items: { type: :object, properties: { name: { type: :string }, size: { type: :integer }, latency: { type: :number } } } }
        }
        run_test!
      end
    end
  end

  path '/api/v1/instance_system/background_jobs' do
    get 'In-flight operations across every family' do
      tags 'Instance system'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'

      response '200', 'operations' do
        schema type: :object, required: %w[redis_error operations], properties: {
          redis_error: { type: :boolean }, scan_complete: { type: :boolean },
          stats: { type: :object, nullable: true }, queues: { type: :array, items: { type: :object } },
          operations: {
            type: :array,
            items: {
              type: :object,
              properties: {
                id: { type: :string, format: :uuid }, record_type: { type: :string, enum: %w[Sync Import ImportSession FamilyExport] },
                type: { type: :string }, family_name: { type: :string, nullable: true }, status: { type: :string },
                updated_at: { type: :string, format: :'date-time' },
                liveness: { type: :string, enum: %w[running unknown queued recent stuck] },
                cancellable: { type: :boolean }, action: { type: :string, enum: %w[mark_stale release_claim mark_failed] }
              }
            }
          }
        }
        run_test!
      end
    end
  end

  path '/api/v1/instance_system/background_jobs/{record_type}/{id}/cancel' do
    parameter name: :record_type, in: :path, type: :string, enum: %w[Sync Import ImportSession FamilyExport]
    parameter name: :id, in: :path, type: :string, format: :uuid

    post 'Mark a lost operation' do
      tags 'Instance system'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'
      description 'Only when no worker runs or holds it and it has been idle for 30 minutes; audited in the debug log.'

      response '404', 'not found' do
        schema '$ref' => '#/components/schemas/ErrorResponse'
        let(:record_type) { 'Import' }
        let(:id) { SecureRandom.uuid }
        run_test!
      end
    end
  end

  path '/api/v1/instance_system/debug_logs' do
    get 'Debug log' do
      tags 'Instance system'
      security [ { webSessionAuth: [] } ]
      produces 'application/json'
      parameter name: :category, in: :query, required: false, type: :string
      parameter name: :level, in: :query, required: false, type: :string
      parameter name: :source, in: :query, required: false, type: :string
      parameter name: :provider_key, in: :query, required: false, type: :string
      parameter name: :start_date, in: :query, required: false, type: :string, format: :date
      parameter name: :end_date, in: :query, required: false, type: :string, format: :date
      parameter name: :family_id, in: :query, required: false, type: :string, format: :uuid
      parameter name: :page, in: :query, required: false, type: :integer
      parameter name: :per_page, in: :query, required: false, type: :integer

      response '200', 'entries, newest first' do
        schema type: :object, required: %w[data pagination filters], properties: {
          data: { type: :array, items: { type: :object } },
          pagination: { type: :object },
          filters: { type: :object, properties: { categories: { type: :array, items: { type: :string } }, levels: { type: :array, items: { type: :string } },
            sources: { type: :array, items: { type: :string } }, provider_keys: { type: :array, items: { type: :string } } } }
        }
        run_test!
      end
    end
  end
end
