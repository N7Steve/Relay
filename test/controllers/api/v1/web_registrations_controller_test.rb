# frozen_string_literal: true

require "test_helper"

class Api::V1::WebRegistrationsControllerTest < ActionDispatch::IntegrationTest
  setup do
    Setting.stubs(:onboarding_state).returns("open")
    Setting.stubs(:invite_only_default_family_id).returns(nil)
  end

  test "describes the sign-up policy" do
    get api_v1_web_registration_url

    assert_response :success
    body = response.parsed_body
    assert_equal true, body["signup_open"]
    assert_equal false, body["invite_code_required"]
    assert_equal false, body["first_user"]
    assert_nil body["invitation"]
    assert_equal "private, no-store", response.headers["Cache-Control"]
  end

  test "an invite-only instance asks for a code, except with an invitation" do
    Setting.stubs(:onboarding_state).returns("invite_only")
    invitation = invitations(:one)

    get api_v1_web_registration_url
    assert_equal true, response.parsed_body["invite_code_required"]

    get api_v1_web_registration_url, params: { invitation: invitation.token }
    body = response.parsed_body
    assert_equal false, body["invite_code_required"]
    assert_equal invitation.email, body.dig("invitation", "email")
    assert_equal invitation.family.name, body.dig("invitation", "family_name")
    assert_equal "member", body.dig("invitation", "role")
  end

  test "signs up into a new family and starts the shared session" do
    assert_difference [ "User.count", "Family.count" ], +1 do
      post api_v1_web_registration_url, params: { email: "web-signup@example.com", password: "Password1!", first_name: "Ana" }, as: :json
    end

    assert_response :created
    body = response.parsed_body
    assert_equal true, body["authenticated"]
    assert_equal "web-signup@example.com", body.dig("user", "email")
    assert_equal "Ana", body.dig("user", "first_name")
    assert_equal "admin", body.dig("user", "role")
    assert cookies[:session_token].present?

    get api_v1_web_session_url
    assert_equal true, response.parsed_body["authenticated"]
  end

  test "the first user of an instance becomes super admin" do
    User.connection.disable_referential_integrity { User.delete_all }

    post api_v1_web_registration_url, params: { email: "first@example.com", password: "Password1!" }, as: :json

    assert_response :created
    assert User.find_by(email: "first@example.com").super_admin?
  end

  test "weak passwords are refused with classic's requirements" do
    assert_no_difference "User.count" do
      post api_v1_web_registration_url, params: { email: "weak@example.com", password: "password" }, as: :json
    end

    assert_response :unprocessable_entity
    body = response.parsed_body
    assert_equal "validation_failed", body["error"]
    assert body["errors"].any? { |message| message.include?("uppercase") }
    assert body["errors"].any? { |message| message.include?("special character") }
    assert cookies[:session_token].blank?
  end

  test "invalid emails are refused" do
    assert_no_difference "User.count" do
      post api_v1_web_registration_url, params: { email: "not-an-email", password: "Password1!" }, as: :json
    end

    assert_response :unprocessable_entity
  end

  test "closed instances refuse sign-ups" do
    Setting.stubs(:onboarding_state).returns("closed")

    get api_v1_web_registration_url
    assert_equal false, response.parsed_body["signup_open"]

    assert_no_difference "User.count" do
      post api_v1_web_registration_url, params: { email: "closed@example.com", password: "Password1!" }, as: :json
    end
    assert_response :forbidden
    assert_equal "signup_closed", response.parsed_body["error"]
  end

  test "invite-only sign-up needs and consumes a valid invite code" do
    Setting.stubs(:onboarding_state).returns("invite_only")

    assert_no_difference "User.count" do
      post api_v1_web_registration_url, params: { email: "code@example.com", password: "Password1!" }, as: :json
      assert_response :unprocessable_entity
      assert_equal "invalid_invite_code", response.parsed_body["error"]

      post api_v1_web_registration_url, params: { email: "code@example.com", password: "Password1!", invite_code: "nope" }, as: :json
      assert_response :unprocessable_entity
      assert_equal "invalid_invite_code", response.parsed_body["error"]
    end

    code = InviteCode.generate!
    assert_difference "User.count", +1 do
      post api_v1_web_registration_url, params: { email: "code@example.com", password: "Password1!", invite_code: code }, as: :json
    end
    assert_response :created
    assert_not InviteCode.exists?(token: code)
  end

  test "a failed sign-up does not burn the invite code" do
    Setting.stubs(:onboarding_state).returns("invite_only")
    code = InviteCode.generate!

    post api_v1_web_registration_url, params: { email: users(:family_admin).email, password: "Password1!", invite_code: code }, as: :json

    assert_response :unprocessable_entity
    assert InviteCode.exists?(token: code)
  end

  test "an invite-only default family receives new members" do
    family = families(:dylan_family)
    Setting.stubs(:onboarding_state).returns("invite_only")
    Setting.stubs(:invite_only_default_family_id).returns(family.id)

    assert_no_difference "Family.count" do
      post api_v1_web_registration_url, params: { email: "default-family@example.com", password: "Password1!" }, as: :json
    end

    assert_response :created
    user = User.find_by(email: "default-family@example.com")
    assert_equal family.id, user.family_id
    assert_equal "member", user.role
  end

  test "an invitation joins its family with its role and email" do
    invitation = invitations(:two)

    assert_no_difference "Family.count" do
      post api_v1_web_registration_url,
        params: { email: "someone-else@example.com", password: "Password1!", invitation: invitation.token }, as: :json
    end

    assert_response :created
    user = User.find_by(email: invitation.email)
    assert_equal invitation.family_id, user.family_id
    assert_equal "admin", user.role
    assert_nil User.find_by(email: "someone-else@example.com")
    assert invitation.reload.accepted_at.present?
    assert_equal invitation.family_id, response.parsed_body.dig("family", "id")
  end

  test "rolls the sign-up back when the session cannot start" do
    Api::V1::WebRegistrationsController.any_instance.stubs(:create_session_for).returns(false)

    assert_no_difference "User.count" do
      post api_v1_web_registration_url, params: { email: "rollback@example.com", password: "Password1!" }, as: :json
    end
    assert_response :unprocessable_entity
  end

  test "sign-up needs the CSRF token" do
    with_forgery_protection do
      assert_no_difference "User.count" do
        post api_v1_web_registration_url, params: { email: "csrf@example.com", password: "Password1!" }, as: :json
      end
      assert_response :forbidden
      assert_equal "invalid_csrf_token", response.parsed_body["error"]

      get api_v1_web_session_url
      token = response.parsed_body["csrf_token"]
      post api_v1_web_registration_url, params: { email: "csrf@example.com", password: "Password1!" },
        headers: { "X-CSRF-Token" => token }, as: :json
      assert_response :created
    end
  end

  test "sign-up is rate limited by ip" do
    assert_includes Rack::Attack.throttles.keys, "web_registration/ip"
    block = Rack::Attack.throttles["web_registration/ip"].block
    request = Rack::Attack::Request.new(Rack::MockRequest.env_for("/api/v1/web_registration", method: "POST", "REMOTE_ADDR" => "203.0.113.9"))
    assert_equal "203.0.113.9", block.call(request)
    assert_nil block.call(Rack::Attack::Request.new(Rack::MockRequest.env_for("/api/v1/web_registration", method: "GET", "REMOTE_ADDR" => "203.0.113.9")))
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
