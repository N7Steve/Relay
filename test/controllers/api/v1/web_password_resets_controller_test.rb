# frozen_string_literal: true

require "test_helper"

class Api::V1::WebPasswordResetsControllerTest < ActionDispatch::IntegrationTest
  include ActionMailer::TestHelper

  setup do
    @user = users(:family_admin)
  end

  test "describes whether resets are available and checks a token" do
    get api_v1_web_password_reset_url
    assert_response :success
    assert_equal({ "enabled" => true }, response.parsed_body)

    get api_v1_web_password_reset_url, params: { token: @user.generate_token_for(:password_reset) }
    assert_equal true, response.parsed_body["token_valid"]

    get api_v1_web_password_reset_url, params: { token: "forged" }
    assert_equal false, response.parsed_body["token_valid"]
  end

  test "requesting a reset emails the user and answers the same for unknown emails" do
    assert_enqueued_emails 1 do
      post api_v1_web_password_reset_url, params: { email: @user.email }, as: :json
    end
    assert_response :accepted
    assert_equal true, response.parsed_body["requested"]

    assert_no_enqueued_emails do
      post api_v1_web_password_reset_url, params: { email: "nobody@example.com" }, as: :json
    end
    assert_response :accepted
    assert_equal true, response.parsed_body["requested"]
  end

  test "SSO-only users get no reset email" do
    assert_no_enqueued_emails do
      post api_v1_web_password_reset_url, params: { email: users(:sso_only).email }, as: :json
    end
    assert_response :accepted
  end

  test "the email links to the interface the reset was requested from" do
    perform_enqueued_jobs do
      post api_v1_web_password_reset_url, params: { email: @user.email }, as: :json
    end
    classic_link = ActionMailer::Base.deliveries.last.html_part&.body.to_s.presence || ActionMailer::Base.deliveries.last.body.to_s
    assert_includes classic_link, "http://example.com/password_reset/edit?token="

    ActionMailer::Base.deliveries.clear
    perform_enqueued_jobs do
      post "http://example.com:#{WebFrontend::DEFAULT_PORT}/api/v1/web_password_reset", params: { email: @user.email }, as: :json
    end
    mail = ActionMailer::Base.deliveries.last
    web_link = mail.html_part&.body.to_s.presence || mail.body.to_s
    assert_includes web_link, "http://example.com:#{WebFrontend::DEFAULT_PORT}/password_reset/edit?token="
  end

  test "the emailed token sets a new password once" do
    token = @user.generate_token_for(:password_reset)

    patch api_v1_web_password_reset_url, params: { token: token, password: "NewPassw0rd!", password_confirmation: "Other" }, as: :json
    assert_response :unprocessable_entity
    assert_not @user.reload.authenticate("NewPassw0rd!")

    patch api_v1_web_password_reset_url, params: { token: token, password: "", password_confirmation: "" }, as: :json
    assert_response :unprocessable_entity

    patch api_v1_web_password_reset_url, params: { token: token, password: "short", password_confirmation: "short" }, as: :json
    assert_response :unprocessable_entity
    assert_not @user.reload.authenticate("short")

    patch api_v1_web_password_reset_url, params: { token: token, password: "NewPassw0rd!", password_confirmation: "NewPassw0rd!" }, as: :json
    assert_response :success
    assert_equal true, response.parsed_body["updated"]
    assert @user.reload.authenticate("NewPassw0rd!")

    # The token dies with the old password.
    patch api_v1_web_password_reset_url, params: { token: token, password: "Again1234!", password_confirmation: "Again1234!" }, as: :json
    assert_response :unprocessable_entity
    assert_equal "invalid_token", response.parsed_body["error"]
  end

  test "SSO-only users cannot set a password with a token" do
    sso_user = users(:sso_only)
    token = sso_user.generate_token_for(:password_reset)

    patch api_v1_web_password_reset_url, params: { token: token, password: "NewSecure1!", password_confirmation: "NewSecure1!" }, as: :json

    assert_response :forbidden
    assert_equal "sso_only_user", response.parsed_body["error"]
    assert_nil sso_user.reload.password_digest
  end

  test "everything is refused while password features are disabled" do
    AuthConfig.stubs(:password_features_enabled?).returns(false)

    get api_v1_web_password_reset_url
    assert_equal false, response.parsed_body["enabled"]

    assert_no_enqueued_emails do
      post api_v1_web_password_reset_url, params: { email: @user.email }, as: :json
    end
    assert_response :forbidden
    assert_equal "password_resets_disabled", response.parsed_body["error"]

    patch api_v1_web_password_reset_url,
      params: { token: @user.generate_token_for(:password_reset), password: "NewPassw0rd!", password_confirmation: "NewPassw0rd!" }, as: :json
    assert_response :forbidden
    assert_not @user.reload.authenticate("NewPassw0rd!")
  end

  test "requests and new passwords need the CSRF token" do
    original = ActionController::Base.allow_forgery_protection
    ActionController::Base.allow_forgery_protection = true

    assert_no_enqueued_emails do
      post api_v1_web_password_reset_url, params: { email: @user.email }, as: :json
    end
    assert_response :forbidden

    patch api_v1_web_password_reset_url,
      params: { token: @user.generate_token_for(:password_reset), password: "NewPassw0rd!", password_confirmation: "NewPassw0rd!" }, as: :json
    assert_response :forbidden
    assert_not @user.reload.authenticate("NewPassw0rd!")
  ensure
    ActionController::Base.allow_forgery_protection = original
  end

  test "requests are rate limited by ip and email" do
    ip_block = Rack::Attack.throttles["web_password_reset/ip"].block
    email_block = Rack::Attack.throttles["web_password_reset/email"].block
    env = Rack::MockRequest.env_for("/api/v1/web_password_reset", method: "POST", "REMOTE_ADDR" => "203.0.113.9",
      "CONTENT_TYPE" => "application/json", input: { email: " Bob@Example.com " }.to_json)
    request = Rack::Attack::Request.new(env)

    assert_equal "203.0.113.9", ip_block.call(request)
    assert_equal "bob@example.com", email_block.call(request)
    assert_equal "203.0.113.9", ip_block.call(Rack::Attack::Request.new(Rack::MockRequest.env_for("/api/v1/web_password_reset", method: "PATCH", "REMOTE_ADDR" => "203.0.113.9")))
  end
end
