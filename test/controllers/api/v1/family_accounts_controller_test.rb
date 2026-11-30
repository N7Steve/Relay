# frozen_string_literal: true

require "test_helper"

class Api::V1::FamilyAccountsControllerTest < ActionDispatch::IntegrationTest
  setup do
    @manager = users(:family_member)
    @manager.update!(role: :super_admin)
    @partner_account = accounts(:investment)
    @key = ApiKey.create!(user: @manager, name: "Family", scopes: %w[read_write], source: "web", display_key: "family_rw_#{SecureRandom.hex(12)}")
    @read_key = ApiKey.create!(user: @manager, name: "Family read", scopes: %w[read], source: "mobile", display_key: "family_ro_#{SecureRandom.hex(12)}")
  end

  test "a family manager sees the other members and the accounts they own" do
    get "/api/v1/family_accounts", headers: api_headers(@key)

    assert_response :success, response.body
    body = response.parsed_body
    assert_equal true, body["show_family_accounts"]
    member_ids = body["members"].map { |row| row["id"] }
    assert_not_includes member_ids, @manager.id
    assert_equal @manager.family.users.where.not(id: @manager.id).count, member_ids.size

    owner = body["members"].find { |row| row["id"] == @partner_account.owner_id }
    account = owner["accounts"].find { |row| row["id"] == @partner_account.id }
    assert account, "the partner's account should be listed under its owner"
    assert_equal owner["role"], @partner_account.owner.role
    assert account.key?("sparkline")
    assert_equal({ "read" => true, "annotate" => true, "write" => true }, account["capabilities"])

    own_ids = body["members"].flat_map { |row| row["accounts"] }.map { |row| row["id"] } + body["unowned_accounts"].map { |row| row["id"] }
    assert_not_includes own_ids, accounts(:depository).id
  end

  test "the sidebar preference is stored for the manager" do
    patch "/api/v1/family_accounts", params: { show_family_accounts: false }, headers: api_headers(@key), as: :json

    assert_response :success, response.body
    assert_equal false, response.parsed_body["show_family_accounts"]
    assert_not @manager.reload.show_family_accounts?

    patch "/api/v1/family_accounts", params: { show_family_accounts: true }, headers: api_headers(@key), as: :json
    assert_response :success
    assert @manager.reload.show_family_accounts?
  end

  test "invalid preference values are rejected" do
    patch "/api/v1/family_accounts", params: { show_family_accounts: "sometimes" }, headers: api_headers(@key), as: :json

    assert_response :unprocessable_entity
    assert @manager.reload.show_family_accounts?
  end

  test "a read-only key cannot change the preference" do
    patch "/api/v1/family_accounts", params: { show_family_accounts: false }, headers: api_headers(@read_key), as: :json

    assert_response :forbidden
    assert @manager.reload.show_family_accounts?
  end

  test "people who are not family managers are refused" do
    @manager.update!(role: :admin)

    get "/api/v1/family_accounts", headers: api_headers(@key)
    assert_response :forbidden

    patch "/api/v1/family_accounts", params: { show_family_accounts: false }, headers: api_headers(@key), as: :json
    assert_response :forbidden
  end

  test "authentication is required" do
    get "/api/v1/family_accounts"

    assert_response :unauthorized
  end
end
