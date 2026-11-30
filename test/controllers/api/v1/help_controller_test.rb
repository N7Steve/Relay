# frozen_string_literal: true

require "test_helper"

class Api::V1::HelpControllerTest < ActionDispatch::IntegrationTest
  setup do
    sign_in users(:family_member)
  end

  test "renders the onboarding guide" do
    get "/api/v1/help/guide", as: :json

    assert_response :ok
    assert_includes response.parsed_body["html"], "<h"
  end

  test "returns the latest release notes" do
    Provider::Github.any_instance.stubs(:fetch_latest_release_notes).returns(
      { name: "v1.2.3", username: "relay", avatar: nil, published_at: Date.new(2026, 11, 1), body: "<p>Notes</p>" }
    )

    get "/api/v1/help/changelog", as: :json

    assert_response :ok
    assert response.parsed_body["available"]
    assert_equal "<p>Notes</p>", response.parsed_body["body_html"]
  end

  test "says when release notes are unavailable" do
    Provider::Github.any_instance.stubs(:fetch_latest_release_notes).returns(nil)

    get "/api/v1/help/changelog", as: :json

    assert_response :ok
    assert_not response.parsed_body["available"]
  end
end
