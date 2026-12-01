# frozen_string_literal: true

require "test_helper"

class Api::V1::AccountSecurityControllerTest < ActionDispatch::IntegrationTest
  setup do
    @user = users(:family_admin)
  end

  test "shows sign-in methods without secrets" do
    sign_in @user

    get "/api/v1/account_security", as: :json

    assert_response :ok
    body = response.parsed_body
    assert body["has_password"]
    assert_not body["mfa_enabled"]
    assert body["sso_unlinkable"]
    assert_equal [ "openid_connect" ], body["sso_identities"].map { |identity| identity["provider"] }
    assert_equal "bob@bobdylan.com", body["sso_identities"].first["email"]
    assert_not body.to_json.include?("otp_secret")
  end

  test "changes the password only with the current one" do
    sign_in @user

    patch "/api/v1/account_security/password", params: { user: { password_challenge: "wrong", password: "NewPassw0rd!", password_confirmation: "NewPassw0rd!" } }, as: :json
    assert_response :unprocessable_entity
    assert_not @user.reload.authenticate("NewPassw0rd!")

    patch "/api/v1/account_security/password", params: { user: { password_challenge: user_password_test, password: "NewPassw0rd!", password_confirmation: "Other" } }, as: :json
    assert_response :unprocessable_entity
    assert_not @user.reload.authenticate("NewPassw0rd!")

    patch "/api/v1/account_security/password", params: { user: { password_challenge: user_password_test, password: "NewPassw0rd!", password_confirmation: "NewPassw0rd!" } }, as: :json
    assert_response :ok
    assert @user.reload.authenticate("NewPassw0rd!")
  end

  test "changes the password from a Relay web session with its CSRF token" do
    original = ActionController::Base.allow_forgery_protection
    ActionController::Base.allow_forgery_protection = true
    get api_v1_web_session_url
    post api_v1_web_session_url, params: { email: @user.email, password: user_password_test },
      headers: { "X-CSRF-Token" => response.parsed_body["csrf_token"] }, as: :json
    assert_response :success
    token = response.parsed_body["csrf_token"]
    body = { user: { password_challenge: user_password_test, password: "NewPassw0rd!", password_confirmation: "NewPassw0rd!" } }

    patch "/api/v1/account_security/password", params: body, as: :json
    assert_response :forbidden
    assert_not @user.reload.authenticate("NewPassw0rd!")

    patch "/api/v1/account_security/password", params: body, headers: { "X-CSRF-Token" => token }, as: :json
    assert_response :ok
    assert @user.reload.authenticate("NewPassw0rd!")
    assert_not @user.authenticate(user_password_test)

    # The session that changed it stays signed in.
    get api_v1_web_session_url
    assert response.parsed_body["authenticated"]
  ensure
    ActionController::Base.allow_forgery_protection = original
  end

  test "rejects a blank or short new password" do
    sign_in @user

    patch "/api/v1/account_security/password", params: { user: { password_challenge: user_password_test, password: "", password_confirmation: "" } }, as: :json
    assert_response :unprocessable_entity
    patch "/api/v1/account_security/password", params: { user: { password_challenge: user_password_test, password: "Short1!", password_confirmation: "Short1!" } }, as: :json
    assert_response :unprocessable_entity
    assert @user.reload.authenticate(user_password_test)
  end

  test "enrols two-step verification with a code and returns backup codes once" do
    sign_in @user

    post "/api/v1/account_security/mfa/setup", as: :json
    assert_response :ok
    secret = response.parsed_body["secret"]
    assert_equal secret, @user.reload.otp_secret
    assert_includes response.parsed_body["qr_svg"], "<svg"
    # Shown through <img>, so it must be valid XML (no duplicated attributes).
    assert_nothing_raised { Nokogiri::XML(response.parsed_body["qr_svg"]) { |config| config.strict } }
    assert_includes response.parsed_body["provisioning_uri"], "otpauth://"

    post "/api/v1/account_security/mfa", params: { code: ROTP::TOTP.new(secret).now }, as: :json

    assert_response :ok
    assert_equal 8, response.parsed_body["backup_codes"].size
    assert @user.reload.otp_required?
  end

  test "a wrong enrolment code discards the pending secret like classic" do
    sign_in @user
    post "/api/v1/account_security/mfa/setup", as: :json

    post "/api/v1/account_security/mfa", params: { code: "000000" }, as: :json

    assert_response :unprocessable_entity
    assert response.parsed_body["restart"]
    assert_nil @user.reload.otp_secret
    assert_not @user.otp_required?
  end

  test "disabling two-step verification also removes passkeys" do
    sign_in @user
    @user.setup_mfa!
    @user.enable_mfa!
    @user.webauthn_credentials.create!(nickname: "Laptop", credential_id: "cred-1", public_key: "key", sign_count: 0)

    delete "/api/v1/account_security/mfa", as: :json

    assert_response :ok
    assert_not @user.reload.otp_required?
    assert_empty @user.webauthn_credentials
  end

  test "removes a passkey" do
    sign_in @user
    @user.setup_mfa!
    @user.enable_mfa!
    credential = @user.webauthn_credentials.create!(nickname: "Phone", credential_id: "cred-2", public_key: "key", sign_count: 0)

    delete "/api/v1/account_security/passkeys/#{credential.id}", as: :json

    assert_response :ok
    assert_empty response.parsed_body["passkeys"]
  end

  test "unlinks an SSO identity" do
    sign_in @user

    delete "/api/v1/account_security/sso_identities/#{oidc_identities(:bob_google).id}", as: :json

    assert_response :ok
    assert_empty @user.oidc_identities.reload
  end

  test "never unlinks the last identity of a passwordless user" do
    sign_in @user
    @user.update_column(:password_digest, nil)

    delete "/api/v1/account_security/sso_identities/#{oidc_identities(:bob_google).id}", as: :json

    assert_response :unprocessable_entity
    assert @user.oidc_identities.reload.any?
  end

  test "an API key cannot manage sign-in credentials" do
    key = ApiKey.create!(user: @user, name: "Script", key: ApiKey.generate_secure_key, scopes: %w[read_write], source: "web")

    post "/api/v1/account_security/mfa/setup", headers: { "X-Api-Key" => key.plain_key }, as: :json

    assert_response :forbidden
    assert_nil @user.reload.otp_secret
  end
end
