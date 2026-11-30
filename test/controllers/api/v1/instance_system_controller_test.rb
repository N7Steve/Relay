# frozen_string_literal: true

require "test_helper"

class Api::V1::InstanceSystemControllerTest < ActionDispatch::IntegrationTest
  setup do
    @super_admin = users(:sure_support_staff)
  end

  test "reports Sidekiq health" do
    sign_in @super_admin

    get "/api/v1/instance_system/health", as: :json

    assert_response :ok
    assert_includes response.parsed_body.keys, "healthy"
    assert_kind_of Array, response.parsed_body["queues"]
  end

  test "lists in-flight operations across families" do
    import = imports(:transaction)
    import.update_columns(status: "importing", updated_at: 1.hour.ago)
    sign_in @super_admin

    get "/api/v1/instance_system/background_jobs", as: :json

    assert_response :ok
    operation = response.parsed_body["operations"].find { |row| row["id"] == import.id }
    assert_equal "Import", operation["record_type"]
    assert_equal "mark_failed", operation["action"]
  end

  test "marks a stuck import as lost and audits it" do
    import = imports(:transaction)
    import.update_columns(status: "importing", updated_at: 1.hour.ago)
    BackgroundJobConsole.any_instance.stubs(:cancellable?).returns(true)
    sign_in @super_admin

    assert_difference -> { DebugLogEntry.where(category: "background_jobs").count }, 1 do
      post "/api/v1/instance_system/background_jobs/Import/#{import.id}/cancel", as: :json
    end

    assert_response :ok
    assert_equal "failed", import.reload.status
    assert_equal @super_admin.id, DebugLogEntry.order(:created_at).last.metadata["actor_user_id"]
  end

  test "refuses to touch a recent operation" do
    import = imports(:transaction)
    import.update_columns(status: "importing", updated_at: Time.current)
    sign_in @super_admin

    post "/api/v1/instance_system/background_jobs/Import/#{import.id}/cancel", as: :json

    assert_response :unprocessable_entity
    assert_equal "importing", import.reload.status
  end

  test "filters the debug log" do
    DebugLogEntry.capture(category: "zz_settings_test", level: "error", message: "Boom", source: "Test")
    DebugLogEntry.capture(category: "other", level: "info", message: "Fine", source: "Test")
    sign_in @super_admin

    get "/api/v1/instance_system/debug_logs", params: { category: "zz_settings_test" }

    assert_response :ok
    assert_equal [ "Boom" ], response.parsed_body["data"].map { |entry| entry["message"] }
    assert_includes response.parsed_body.dig("filters", "categories"), "other"
  end

  test "family administrators cannot read instance diagnostics" do
    sign_in users(:family_admin)

    get "/api/v1/instance_system/debug_logs", as: :json

    assert_response :forbidden
  end
end
