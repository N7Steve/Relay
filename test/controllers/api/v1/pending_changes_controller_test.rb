# frozen_string_literal: true

require "test_helper"

class Api::V1::PendingChangesControllerTest < ActionDispatch::IntegrationTest
  setup do
    Mcp::Configuration.stubs(:enabled?).returns(true)
    @user = users(:family_admin)
    @key = ApiKey.create!(user: @user, name: "Agent", key: ApiKey.generate_secure_key, scopes: %w[read_write], source: "mobile")
    access = Api::Access.new(user: @user, scopes: @key.scopes, credential: @key)
    receipt = Mcp::ChangeSet.stage!(access: access, name: "create_tag", arguments: { name: "Proposed tag", idempotency_key: "pending-api" })
    @change_set = Mcp::ChangeSet.find(receipt[:change_set_id])
  end

  test "lists the user's proposals with a review token" do
    sign_in @user

    get "/api/v1/pending_changes"

    assert_response :success
    row = response.parsed_body["data"].find { |item| item["id"] == @change_set.id }
    assert row, "the staged proposal should be listed"
    assert_equal "pending", row["status"]
    assert row["review_token"].present?
    assert_equal 1, row["operations_count"]
    assert_equal "tags", row.dig("groups", 0, "type")
  end

  test "approving with the review token queues the proposal" do
    sign_in @user

    assert_enqueued_with(job: Mcp::ApplyChangeSetJob) do
      post "/api/v1/pending_changes/#{@change_set.id}/approve", params: { review_token: @change_set.review_token }, as: :json
    end

    assert_response :success
    assert_equal "approved", @change_set.reload.status
  end

  test "rejecting marks the proposal as rejected" do
    sign_in @user

    post "/api/v1/pending_changes/#{@change_set.id}/reject", params: { review_token: @change_set.review_token }, as: :json

    assert_response :success
    assert_equal "rejected", @change_set.reload.status
  end

  test "a stale review token is refused" do
    sign_in @user

    post "/api/v1/pending_changes/#{@change_set.id}/approve", params: { review_token: "stale" }, as: :json

    assert_response :unprocessable_entity
    assert_equal "pending", @change_set.reload.status
  end

  test "the agent's own API key cannot review proposals" do
    post "/api/v1/pending_changes/#{@change_set.id}/approve",
      params: { review_token: @change_set.review_token },
      headers: { "X-Api-Key" => @key.plain_key }, as: :json

    assert_response :forbidden
    assert_equal "pending", @change_set.reload.status
  end

  test "another family's member cannot see the proposal" do
    sign_in users(:empty)

    post "/api/v1/pending_changes/#{@change_set.id}/approve", params: { review_token: @change_set.review_token }, as: :json

    assert_response :not_found
  end
end
