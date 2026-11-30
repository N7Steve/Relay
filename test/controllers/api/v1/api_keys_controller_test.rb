# frozen_string_literal: true

require "test_helper"

class Api::V1::ApiKeysControllerTest < ActionDispatch::IntegrationTest
  setup do
    @user = users(:family_admin)
    @user.api_keys.active.destroy_all
  end

  test "the web session creates a key and sees its value once" do
    sign_in @user

    assert_difference -> { @user.api_keys.active.count }, 1 do
      post "/api/v1/api_keys", params: { api_key: { name: "Spreadsheet", scopes: "read" } }, as: :json
    end

    assert_response :created
    body = response.parsed_body
    assert_equal "Spreadsheet", body["name"]
    assert_equal [ "read" ], body["scopes"]
    assert_equal 64, body["key"].length
    assert_equal ApiKey.find_by_value(body["key"]).id, body["id"]
  end

  test "rejects an unknown permission level" do
    sign_in @user

    assert_no_difference -> { ApiKey.count } do
      post "/api/v1/api_keys", params: { api_key: { name: "Admin", scopes: "admin" } }, as: :json
    end

    assert_response :unprocessable_entity
  end

  test "rejects a duplicate active name" do
    ApiKey.create!(user: @user, name: "Twice", key: ApiKey.generate_secure_key, scopes: %w[read], source: "web")
    sign_in @user

    post "/api/v1/api_keys", params: { api_key: { name: "Twice", scopes: "read" } }, as: :json

    assert_response :unprocessable_entity
  end

  test "an API key cannot mint another key" do
    key = ApiKey.create!(user: @user, name: "Existing", key: ApiKey.generate_secure_key, scopes: %w[read_write], source: "web")

    assert_no_difference -> { ApiKey.count } do
      post "/api/v1/api_keys", params: { api_key: { name: "Escalated", scopes: "read_write" } },
        headers: { "X-Api-Key" => key.plain_key }, as: :json
    end

    assert_response :forbidden
  end

  test "requires authentication" do
    post "/api/v1/api_keys", params: { api_key: { name: "Anonymous", scopes: "read" } }, as: :json

    assert_response :unauthorized
  end
end
