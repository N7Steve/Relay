# frozen_string_literal: true

require "test_helper"

class Api::V1::HostingControllerTest < ActionDispatch::IntegrationTest
  setup do
    @admin = users(:family_admin)
    @super_admin = users(:sure_support_staff)
    Setting.brand_fetch_client_id = "stored-client-secret"
  end

  test "an administrator sees the logo key state but never its value" do
    sign_in @admin

    get "/api/v1/hosting", as: :json

    assert_response :ok
    body = response.parsed_body
    assert body.dig("brand_fetch", "configured")
    assert_not response.body.include?("stored-client-secret")
    assert_nil body["invite_codes"], "registration settings are for super administrators"
  end

  test "an administrator replaces and clears the logo key" do
    sign_in @admin

    patch "/api/v1/hosting", params: { setting: { brand_fetch_client_id: " new-key " } }, as: :json
    assert_response :ok
    assert_equal "new-key", Setting.brand_fetch_client_id

    patch "/api/v1/hosting", params: { setting: { brand_fetch_client_id: "" } }, as: :json
    assert_not response.parsed_body.dig("brand_fetch", "configured")
  end

  test "registration settings need a super administrator" do
    sign_in @admin

    patch "/api/v1/hosting", params: { setting: { onboarding_state: "closed" } }, as: :json

    assert_response :forbidden
  end

  test "a super administrator changes registration and manages invite codes" do
    sign_in @super_admin

    patch "/api/v1/hosting", params: { setting: { onboarding_state: "invite_only" } }, as: :json
    assert_response :ok
    assert_equal "invite_only", Setting.onboarding_state

    assert_difference -> { InviteCode.count }, 1 do
      post "/api/v1/hosting/invite_codes", as: :json
    end
    code = response.parsed_body["invite_codes"].last
    assert_response :created

    assert_difference -> { InviteCode.count }, -1 do
      delete "/api/v1/hosting/invite_codes/#{code['id']}", as: :json
    end
  end

  test "rejects an unknown registration mode" do
    sign_in @super_admin

    patch "/api/v1/hosting", params: { setting: { onboarding_state: "everyone" } }, as: :json

    assert_response :unprocessable_entity
  end

  test "rejects an invalid sync time" do
    sign_in @admin

    patch "/api/v1/hosting", params: { setting: { auto_sync_time: "25:99" } }, as: :json

    assert_response :unprocessable_entity
  end

  test "clearing the cache queues a job for the family" do
    sign_in @admin

    assert_enqueued_with(job: DataCacheClearJob) do
      delete "/api/v1/hosting/cache", as: :json
    end
    assert_response :accepted
  end

  test "members cannot read hosting settings" do
    sign_in users(:family_member)

    get "/api/v1/hosting", as: :json

    assert_response :forbidden
  end
end
