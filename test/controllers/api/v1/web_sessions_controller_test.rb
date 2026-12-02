# frozen_string_literal: true

require "test_helper"

class Api::V1::WebSessionsControllerTest < ActionDispatch::IntegrationTest
  setup do
    @user = users(:family_member)
  end

  test "anonymous visitors get a CSRF token and no identity" do
    get api_v1_web_session_url

    assert_response :success
    body = response.parsed_body
    assert_equal false, body["authenticated"]
    assert body["csrf_token"].present?
    assert_nil body["user"]
    assert_equal "private, no-store", response.headers["Cache-Control"]
  end

  test "signing in sets the shared session cookie and describes the user" do
    post api_v1_web_session_url, params: { email: @user.email, password: user_password_test }, as: :json

    assert_response :success
    body = response.parsed_body
    assert_equal true, body["authenticated"]
    assert_equal @user.id, body.dig("user", "id")
    assert_equal @user.family_id, body.dig("family", "id")
    assert_equal @user.family.currency, body.dig("family", "currency")
    assert_equal false, body.dig("user", "family_manager")
    assert_equal true, body.dig("user", "show_family_accounts")
    assert_equal @user.shared_expenses_enabled?, body.dig("user", "shared_expenses")
    assert cookies[:session_token].present?

    # The classic interface accepts the same cookie.
    get root_url
    assert_response :success
  end

  test "a classic sign-in is visible to the web app" do
    sign_in @user

    get api_v1_web_session_url
    assert_response :success
    assert_equal @user.email, response.parsed_body.dig("user", "email")
  end

  test "the session links the profile picture, or none so the initials show" do
    freeze_time
    @user.profile_image.purge if @user.profile_image.attached?
    sign_in @user

    get api_v1_web_session_url
    assert_nil response.parsed_body.dig("user", "avatar_url")
    assert_equal @user.initials, response.parsed_body.dig("user", "initials")

    file_fixture("profile_image.png").open("rb") do |image|
      @user.profile_image.attach(io: image, filename: "avatar.png", content_type: "image/png")
    end

    get api_v1_web_session_url
    avatar_url = response.parsed_body.dig("user", "avatar_url")
    assert_equal api_v1_user_avatar_path(@user, v: @user.profile_image.blob.id), avatar_url

    get avatar_url
    assert_response :success
    assert_equal "image/webp", response.media_type

    file_fixture("profile_image.png").open("rb") do |image|
      @user.profile_image.attach(io: image, filename: "replacement.png", content_type: "image/png")
    end

    get api_v1_web_session_url
    assert_response :success
    replacement_url = response.parsed_body.dig("user", "avatar_url")
    assert_equal api_v1_user_avatar_path(@user, v: @user.profile_image.blob.id), replacement_url
    refute_equal avatar_url, replacement_url
  end

  test "the session serves retired themes as their successor" do
    User.where(id: @user.id).update_all([ "theme = ?", "niebla" ])
    sign_in @user

    get api_v1_web_session_url
    assert_equal "aurora", response.parsed_body.dig("user", "theme")

    post "/api/v1/actions/get_preferences", params: { arguments: {} }, as: :json
    assert_response :success
    assert_equal "aurora", response.parsed_body["theme"]
  end

  test "wrong credentials are rejected without a session" do
    post api_v1_web_session_url, params: { email: @user.email, password: "wrong" }, as: :json

    assert_response :unauthorized
    assert_equal "invalid_credentials", response.parsed_body["error"]
    assert cookies[:session_token].blank?
  end

  test "deactivated users cannot sign in" do
    @user.update_columns(active: false)
    post api_v1_web_session_url, params: { email: @user.email, password: user_password_test }, as: :json

    assert_response :forbidden
    assert_equal "account_deactivated", response.parsed_body["error"]
  end

  test "MFA users finish signing in with their code" do
    @user.setup_mfa!
    @user.enable_mfa!

    post api_v1_web_session_url, params: { email: @user.email, password: user_password_test }, as: :json
    assert_response :success
    assert_equal false, response.parsed_body["authenticated"]
    assert_equal true, response.parsed_body["mfa_required"]
    assert cookies[:session_token].blank?

    post mfa_api_v1_web_session_url, params: { code: "000000" }, as: :json
    assert_response :unauthorized

    code = ROTP::TOTP.new(@user.otp_secret, issuer: "Sure Finances").now
    post mfa_api_v1_web_session_url, params: { code: code }, as: :json
    assert_response :success
    assert_equal true, response.parsed_body["authenticated"]
    assert cookies[:session_token].present?
  end

  test "MFA verification requires a password step first" do
    post mfa_api_v1_web_session_url, params: { code: "123456" }, as: :json
    assert_response :unprocessable_entity
  end

  test "signing out ends the shared session" do
    sign_in @user
    delete api_v1_web_session_url

    assert_response :success
    assert_equal false, response.parsed_body["authenticated"]
    get api_v1_accounts_url
    assert_response :unauthorized
  end

  test "an API key cannot sign out a web session" do
    key = ApiKey.create!(user: @user, name: "Web", scopes: [ "read_write" ], display_key: ApiKey.generate_secure_key)
    delete api_v1_web_session_url, headers: api_headers(key)

    assert_response :forbidden
  end

  test "the session cookie authenticates API reads with full web permissions" do
    sign_in @user

    get api_v1_context_url
    assert_response :success
    assert_equal "web_session", response.parsed_body.dig("authentication", "method")
    assert_equal [ "read_write" ], response.parsed_body.dig("authentication", "scopes")

    get api_v1_accounts_url
    assert_response :success
    assert_equal @user.accessible_accounts.count, response.parsed_body.dig("pagination", "total_count")
  end

  test "the session cookie runs planning and reporting operations" do
    sign_in @user
    month = Date.current.beginning_of_month.iso8601

    post "/api/v1/actions/get_agenda", params: { arguments: { month: month } }, as: :json
    assert_response :success
    assert_equal month, response.parsed_body["month"]

    post "/api/v1/actions/list_budgets", params: { arguments: { per_page: 100 } }, as: :json
    assert_response :success
    assert response.parsed_body.key?("data")

    post "/api/v1/actions/get_monthly_summary", params: { arguments: { months: 12, end_month: month } }, as: :json
    assert_response :success
    assert_equal @user.family.currency, response.parsed_body["currency"]
  end

  test "the session cookie updates the user's own profile and preferences" do
    sign_in @user

    post "/api/v1/actions/update_profile", params: { arguments: { first_name: "Jake", idempotency_key: "web-profile-1" } }, as: :json
    assert_response :success
    assert_equal "Jake", @user.reload.first_name

    post "/api/v1/actions/update_preferences", params: { arguments: { theme: "dark", idempotency_key: "web-prefs-1" } }, as: :json
    assert_response :success
    assert_equal "dark", response.parsed_body["theme"]
    assert_equal "dark", @user.reload.theme

    post "/api/v1/actions/update_preferences", params: { arguments: { theme: "ilos", idempotency_key: "web-prefs-2" } }, as: :json
    assert_response :success
    assert_equal "ilos", response.parsed_body["theme"]
    assert_equal "ilos", @user.reload.theme

    post "/api/v1/actions/get_security_status", params: { arguments: {} }, as: :json
    assert_response :success
    assert response.parsed_body.key?("mfa_enabled")
  end

  test "the session cookie runs planning writes with an idempotency key" do
    sign_in @user
    month = Date.current.next_month.beginning_of_month.iso8601

    post "/api/v1/actions/create_budget", params: { arguments: { month: month } }, as: :json
    assert_response :unprocessable_entity

    post "/api/v1/actions/create_budget", params: { arguments: { month: month, idempotency_key: "web-budget-1" } }, as: :json
    assert_response :success
    assert_equal month, response.parsed_body["start_date"]
  end

  test "explicit credentials take precedence over the session cookie" do
    sign_in @user
    get api_v1_context_url, headers: { "X-Api-Key" => "invalid" }

    assert_response :unauthorized
  end

  test "cookie-authenticated writes need the CSRF token" do
    with_forgery_protection do
      post api_v1_web_session_url, params: { email: @user.email, password: user_password_test }, as: :json
      assert_response :forbidden
      assert_equal "invalid_csrf_token", response.parsed_body["error"]

      get api_v1_web_session_url
      token = response.parsed_body["csrf_token"]
      post api_v1_web_session_url, params: { email: @user.email, password: user_password_test },
        headers: { "X-CSRF-Token" => token }, as: :json
      assert_response :success
      token = response.parsed_body["csrf_token"]

      post api_v1_tags_url, params: { tag: { name: "Sin token" } }, as: :json
      assert_response :forbidden
      assert_equal "invalid_csrf_token", response.parsed_body["error"]

      post api_v1_tags_url, params: { tag: { name: "Con token" } }, headers: { "X-CSRF-Token" => token }, as: :json
      assert_response :created
    end
  end

  private
    def with_forgery_protection
      original = ActionController::Base.allow_forgery_protection
      ActionController::Base.allow_forgery_protection = true
      yield
    ensure
      ActionController::Base.allow_forgery_protection = original
    end
end
