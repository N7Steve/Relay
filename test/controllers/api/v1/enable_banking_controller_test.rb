# frozen_string_literal: true

require "test_helper"
require "openssl"

class Api::V1::EnableBankingControllerTest < ActionDispatch::IntegrationTest
  setup do
    @admin = users(:family_admin)
    @member = users(:family_member)
    @family = @admin.family
    @pem = OpenSSL::PKey::RSA.new(2048).to_pem
  end

  test "rejects API keys and non-admin users for human browser flows" do
    key = ApiKey.create!(user: @admin, name: "Bot", scopes: %w[read_write], source: "web", display_key: "eb_bot_#{SecureRandom.hex(12)}")
    post "/api/v1/enable_banking/connections",
      params: { name: "BBVA", country_code: "ES", application_id: "app-1", client_certificate: @pem },
      headers: { "X-Api-Key" => key.display_key },
      as: :json
    assert_response :forbidden

    sign_in @member
    post "/api/v1/enable_banking/connections",
      params: { name: "BBVA", country_code: "ES", application_id: "app-1", client_certificate: @pem },
      as: :json
    assert_response :forbidden
  end

  test "signed-in admin can store credentials, list banks, authorize and reauthorize without leaking secrets" do
    sign_in @admin

    post "/api/v1/enable_banking/connections",
      params: { name: "Mi banco", country_code: "ES", application_id: "secret-app-id", client_certificate: @pem, sync_start_date: "2026-01-01" },
      as: :json
    assert_response :created, response.body
    item_id = response.parsed_body.fetch("id")
    refute_match(/secret-app-id|BEGIN RSA PRIVATE KEY|BEGIN PRIVATE KEY/, response.body)

    previous = ENV["RELAY_EXTERNAL_BANK_SYNC_ENABLED"]
    ENV["RELAY_EXTERNAL_BANK_SYNC_ENABLED"] = "true"

    Provider::EnableBanking.any_instance.stubs(:get_aspsps).returns(
      aspsps: [
        { name: "BBVA", country: "ES", beta: false, psu_types: [ "personal" ], auth_methods: [ { approach: "REDIRECT" } ] }
      ]
    )

    get "/api/v1/enable_banking/connections/#{item_id}/aspsps", as: :json
    assert_response :success, response.body
    assert_equal [ "BBVA" ], response.parsed_body.fetch("aspsps").map { |row| row["name"] }

    Provider::EnableBanking.any_instance.stubs(:start_authorization).returns(
      url: "https://auth.enablebanking.com/start/abc",
      authorization_id: "auth-123"
    )

    post "/api/v1/enable_banking/connections/#{item_id}/authorize",
      params: { aspsp_name: "BBVA", psu_type: "personal", return_account_id: accounts(:depository).id },
      as: :json
    assert_response :success, response.body
    assert_equal "https://auth.enablebanking.com/start/abc", response.parsed_body.fetch("authorization_url")

    post "/api/v1/enable_banking/connections/#{item_id}/reauthorize", as: :json
    assert_response :success, response.body
    assert_equal "https://auth.enablebanking.com/start/abc", response.parsed_body.fetch("authorization_url")
  ensure
    ENV["RELAY_EXTERNAL_BANK_SYNC_ENABLED"] = previous
  end

  test "aspsps and authorize respect ExternalAccess bank_sync suspension" do
    sign_in @admin
    item = enable_banking_items(:one)

    previous = ENV["RELAY_EXTERNAL_BANK_SYNC_ENABLED"]
    ENV["RELAY_EXTERNAL_BANK_SYNC_ENABLED"] = "false"

    get "/api/v1/enable_banking/connections/#{item.id}/aspsps", as: :json
    assert_response :unprocessable_entity

    post "/api/v1/enable_banking/connections/#{item.id}/authorize",
      params: { aspsp_name: "BBVA" },
      as: :json
    assert_response :unprocessable_entity
  ensure
    ENV["RELAY_EXTERNAL_BANK_SYNC_ENABLED"] = previous
  end
end
