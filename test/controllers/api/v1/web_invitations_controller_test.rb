# frozen_string_literal: true

require "test_helper"

class Api::V1::WebInvitationsControllerTest < ActionDispatch::IntegrationTest
  setup do
    @invitation = invitations(:one)
  end

  test "anyone with a pending link sees who invites them and where" do
    get api_v1_web_invitation_url(@invitation.token)

    assert_response :success
    body = response.parsed_body
    assert_equal @invitation.email, body["email"]
    assert_equal "member", body["role"]
    assert_equal @invitation.family.name, body["family_name"]
    assert_equal @invitation.inviter.display_name, body["inviter_name"]
    assert_equal true, body["signup_open"]
    assert_nil body["token"]
  end

  test "unknown, expired and accepted links are not found" do
    get api_v1_web_invitation_url("does-not-exist")
    assert_response :not_found

    @invitation.update_columns(expires_at: 1.day.ago)
    get api_v1_web_invitation_url(@invitation.token)
    assert_response :not_found

    invitations(:two).update_columns(accepted_at: Time.current)
    get api_v1_web_invitation_url(invitations(:two).token)
    assert_response :not_found
  end

  test "an existing user joins by signing in with the link" do
    user = users(:new_email)
    @invitation.update!(email: user.email)

    post api_v1_web_session_url, params: { email: user.email, password: user_password_test, invitation: @invitation.token }, as: :json

    assert_response :success
    assert_equal true, response.parsed_body["joined_family"]
    assert_equal @invitation.family_id, response.parsed_body.dig("family", "id")
    assert_equal @invitation.family_id, user.reload.family_id
    assert @invitation.reload.accepted_at.present?
  end

  test "a signed-in user with the invited email accepts the link" do
    user = users(:new_email)
    @invitation.update!(email: user.email)
    sign_in user

    post accept_api_v1_web_invitation_url(@invitation.token), as: :json

    assert_response :success
    body = response.parsed_body
    assert_equal true, body["joined_family"]
    assert_equal @invitation.family_id, body.dig("family", "id")
    assert_equal "member", user.reload.role
    assert @invitation.reload.accepted_at.present?
  end

  test "a link for another email cannot be accepted" do
    user = users(:new_email)
    sign_in user

    post accept_api_v1_web_invitation_url(@invitation.token), as: :json

    assert_response :unprocessable_entity
    assert_equal "invitation_email_mismatch", response.parsed_body["error"]
    assert_nil @invitation.reload.accepted_at
    assert_not_equal @invitation.family_id, user.reload.family_id
  end

  test "accepting needs a signed-in browser session" do
    post accept_api_v1_web_invitation_url(@invitation.token), as: :json
    assert_response :unauthorized

    user = users(:new_email)
    @invitation.update!(email: user.email)
    key = ApiKey.create!(user: user, name: "Web", scopes: [ "read_write" ], display_key: ApiKey.generate_secure_key)
    post accept_api_v1_web_invitation_url(@invitation.token), headers: api_headers(key), as: :json
    assert_response :forbidden
    assert_nil @invitation.reload.accepted_at
  end

  test "only the web session receives the manual invitation link" do
    admin = users(:family_admin)
    sign_in admin

    post "/api/v1/actions/list_invitations", params: { arguments: {} }, as: :json
    assert_response :success
    row = response.parsed_body["data"].find { |item| item["id"] == @invitation.id }
    assert_equal "/invitations/#{@invitation.token}/accept", row["accept_path"]

    key = ApiKey.create!(user: admin, name: "Docs", scopes: [ "read_write" ], display_key: ApiKey.generate_secure_key)
    post "/api/v1/actions/list_invitations", params: { arguments: {} }, headers: api_headers(key), as: :json
    assert_response :success
    row = response.parsed_body["data"].find { |item| item["id"] == @invitation.id }
    assert_not row.key?("accept_path")
  end

  test "lookups are rate limited by ip" do
    block = Rack::Attack.throttles["web_invitations/ip"].block
    request = Rack::Attack::Request.new(Rack::MockRequest.env_for("/api/v1/web_invitations/abc", "REMOTE_ADDR" => "203.0.113.9"))
    assert_equal "203.0.113.9", block.call(request)
  end
end
