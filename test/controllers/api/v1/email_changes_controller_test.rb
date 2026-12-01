# frozen_string_literal: true

require "test_helper"

class Api::V1::EmailChangesControllerTest < ActionDispatch::IntegrationTest
  setup do
    @user = users(:family_member)
  end

  test "shows the email and any pending change" do
    pending = users(:new_email)
    sign_in pending

    get api_v1_email_change_url

    assert_response :success
    assert_equal pending.email, response.parsed_body["email"]
    assert_equal "new@example.com", response.parsed_body["unconfirmed_email"]
  end

  test "a new address waits for confirmation when the instance requires it" do
    Setting.stubs(:require_email_confirmation).returns(true)
    sign_in @user
    original = @user.email

    assert_enqueued_emails 1 do
      post api_v1_email_change_url, params: { email: "Jakob.New@Example.com" }, as: :json
    end

    assert_response :success
    body = response.parsed_body
    assert_equal true, body["confirmation_sent"]
    assert_equal original, body["email"]
    assert_equal "jakob.new@example.com", body["unconfirmed_email"]
    assert_equal original, @user.reload.email

    # The classic confirmation link finishes the change.
    get new_email_confirmation_url(token: @user.generate_token_for(:email_confirmation))
    assert_equal "jakob.new@example.com", @user.reload.email
    assert_nil @user.unconfirmed_email
  end

  test "the address changes at once when confirmation is not required" do
    Setting.stubs(:require_email_confirmation).returns(false)
    sign_in @user

    assert_no_enqueued_emails do
      post api_v1_email_change_url, params: { email: "jakob.direct@example.com" }, as: :json
    end

    assert_response :success
    assert_equal false, response.parsed_body["confirmation_sent"]
    assert_equal "jakob.direct@example.com", @user.reload.email
  end

  test "invalid, unchanged and taken addresses are refused" do
    Setting.stubs(:require_email_confirmation).returns(false)
    sign_in @user

    post api_v1_email_change_url, params: { email: "not-an-email" }, as: :json
    assert_response :unprocessable_entity

    post api_v1_email_change_url, params: { email: @user.email.upcase }, as: :json
    assert_response :unprocessable_entity

    post api_v1_email_change_url, params: { email: users(:family_admin).email }, as: :json
    assert_response :unprocessable_entity
    assert_not_equal users(:family_admin).email, @user.reload.email
  end

  test "resends the confirmation only while a change is pending" do
    sign_in @user
    post resend_api_v1_email_change_url, as: :json
    assert_response :unprocessable_entity

    pending = users(:new_email)
    sign_in pending
    assert_enqueued_emails 1 do
      post resend_api_v1_email_change_url, as: :json
    end
    assert_response :success
    assert_equal true, response.parsed_body["confirmation_sent"]
  end

  test "API keys cannot change the sign-in email" do
    key = ApiKey.create!(user: @user, name: "Web", scopes: [ "read_write" ], display_key: ApiKey.generate_secure_key)

    post api_v1_email_change_url, params: { email: "key-change@example.com" }, headers: api_headers(key), as: :json
    assert_response :forbidden

    get api_v1_email_change_url, headers: api_headers(key)
    assert_response :forbidden
  end

  test "needs authentication" do
    get api_v1_email_change_url
    assert_response :unauthorized
  end
end
