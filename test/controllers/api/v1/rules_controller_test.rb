# frozen_string_literal: true

require "test_helper"

class Api::V1::RulesControllerTest < ActionDispatch::IntegrationTest
  setup do
    @user = users(:family_admin)
    @family = @user.family

    @user.api_keys.active.destroy_all
    @api_key = ApiKey.create!(
      user: @user,
      name: "Test Read Key",
      scopes: [ "read" ],
      source: "web",
      display_key: "test_read_#{SecureRandom.hex(8)}"
    )

    Redis.new.del("api_rate_limit:#{@api_key.id}")

    @rule = @family.rules.build(
      name: "Coffee cleanup",
      resource_type: "transaction",
      active: true,
      effective_date: Date.new(2024, 1, 1)
    )
    @rule.conditions.build(condition_type: "transaction_name", operator: "like", value: "coffee")
    @rule.actions.build(action_type: "set_transaction_name", value: "Coffee")
    @rule.save!
  end

  test "should list rules" do
    get api_v1_rules_url, headers: api_headers(@api_key)
    assert_response :success

    json_response = JSON.parse(response.body)
    assert json_response["data"].any? { |rule| rule["id"] == @rule.id }
    assert_equal @family.rules.count, json_response["meta"]["total_count"]
  end

  test "should not list another family's rules" do
    other_family = Family.create!(name: "Other Family", currency: "USD", locale: "en")
    other_rule = other_family.rules.build(name: "Other", resource_type: "transaction", active: true)
    other_rule.conditions.build(condition_type: "transaction_name", operator: "like", value: "other")
    other_rule.actions.build(action_type: "set_transaction_name", value: "Other")
    other_rule.save!

    get api_v1_rules_url, headers: api_headers(@api_key)
    assert_response :success

    rule_ids = JSON.parse(response.body)["data"].map { |rule| rule["id"] }
    assert_includes rule_ids, @rule.id
    assert_not_includes rule_ids, other_rule.id
  end

  test "should require authentication when listing rules" do
    get api_v1_rules_url

    assert_response :unauthorized
  end

  test "should require read scope when listing rules" do
    api_key_without_read = api_key_without_read_scope

    get api_v1_rules_url, headers: api_headers(api_key_without_read)

    assert_response :forbidden
    json_response = JSON.parse(response.body)
    assert_equal "insufficient_scope", json_response["error"]
  ensure
    api_key_without_read&.destroy
  end

  test "should filter rules by active status" do
    inactive_rule = @family.rules.build(name: "Inactive", resource_type: "transaction", active: false)
    inactive_rule.conditions.build(condition_type: "transaction_name", operator: "like", value: "ignore")
    inactive_rule.actions.build(action_type: "set_transaction_name", value: "Ignore")
    inactive_rule.save!

    get api_v1_rules_url, params: { active: true }, headers: api_headers(@api_key)
    assert_response :success

    json_response = JSON.parse(response.body)
    rule_ids = json_response["data"].map { |rule| rule["id"] }
    assert_includes rule_ids, @rule.id
    assert_not_includes rule_ids, inactive_rule.id
  end

  test "should reject invalid active filter" do
    get api_v1_rules_url, params: { active: "not_boolean" }, headers: api_headers(@api_key)

    assert_response :unprocessable_entity
    json_response = JSON.parse(response.body)
    assert_equal "validation_failed", json_response["error"]
  end

  test "should reject unsupported resource type filter" do
    get api_v1_rules_url, params: { resource_type: "account" }, headers: api_headers(@api_key)

    assert_response :unprocessable_entity
    json_response = JSON.parse(response.body)
    assert_equal "validation_failed", json_response["error"]
  end

  test "should show rule with conditions and actions" do
    get api_v1_rule_url(@rule), headers: api_headers(@api_key)
    assert_response :success

    rule = JSON.parse(response.body)["data"]
    assert_equal @rule.id, rule["id"]
    assert_equal "Coffee cleanup", rule["name"]
    assert_equal "transaction", rule["resource_type"]
    assert_equal true, rule["active"]
    assert_equal "2024-01-01", rule["effective_date"]

    assert_equal 1, rule["conditions"].length
    assert_equal "transaction_name", rule["conditions"].first["condition_type"]
    assert_equal "like", rule["conditions"].first["operator"]
    assert_equal "coffee", rule["conditions"].first["value"]

    assert_equal 1, rule["actions"].length
    assert_equal "set_transaction_name", rule["actions"].first["action_type"]
    assert_equal "Coffee", rule["actions"].first["value"]
  end

  test "should require authentication when showing a rule" do
    get api_v1_rule_url(@rule)

    assert_response :unauthorized
  end

  test "should require read scope when showing a rule" do
    api_key_without_read = api_key_without_read_scope

    get api_v1_rule_url(@rule), headers: api_headers(api_key_without_read)

    assert_response :forbidden
    json_response = JSON.parse(response.body)
    assert_equal "insufficient_scope", json_response["error"]
  ensure
    api_key_without_read&.destroy
  end

  test "should not show another family's rule" do
    other_family = Family.create!(name: "Other Family", currency: "USD", locale: "en")
    other_rule = other_family.rules.build(name: "Other", resource_type: "transaction", active: true)
    other_rule.conditions.build(condition_type: "transaction_name", operator: "like", value: "other")
    other_rule.actions.build(action_type: "set_transaction_name", value: "Other")
    other_rule.save!

    get api_v1_rule_url(other_rule), headers: api_headers(@api_key)
    assert_response :not_found
    json_response = JSON.parse(response.body)
    assert_equal "record_not_found", json_response["error"]
  end

  test "counts the transactions a rule would change" do
    get affected_count_api_v1_rule_url(@rule), headers: api_headers(@api_key)

    assert_response :success
    body = JSON.parse(response.body)
    assert_equal @rule.id, body["rule_id"]
    assert_equal @rule.affected_resource_count, body["count"]
  end

  test "counts the transactions all rules would change" do
    get affected_count_api_v1_rules_url, headers: api_headers(@api_key)

    assert_response :success
    body = JSON.parse(response.body)
    assert_equal @family.rules.count, body["rules_count"]
    assert_equal Rule.total_affected_resource_count(@family.rules.to_a), body["count"]
  end

  test "applying a rule activates it and queues it overwriting locks by default" do
    @rule.update!(active: false)

    assert_enqueued_with(job: RuleJob, args: [ @rule, { ignore_attribute_locks: true } ]) do
      post apply_api_v1_rule_url(@rule), headers: api_headers(write_key)
    end

    assert_response :accepted
    assert @rule.reload.active?
  end

  test "applying a rule can respect locked attributes" do
    assert_enqueued_with(job: RuleJob, args: [ @rule, { ignore_attribute_locks: false } ]) do
      post apply_api_v1_rule_url(@rule, ignore_attribute_locks: false), headers: api_headers(write_key)
    end

    assert_response :accepted
  end

  test "apply all queues every rule of the family" do
    assert_enqueued_with(job: ApplyAllRulesJob, args: [ @family ]) do
      post apply_all_api_v1_rules_url, headers: api_headers(write_key)
    end

    assert_response :accepted
  end

  test "delete all removes only this family's rules" do
    other_rule = other_family_rule

    delete destroy_all_api_v1_rules_url, headers: api_headers(write_key)

    assert_response :success
    assert_equal 0, @family.rules.reload.count
    assert Rule.exists?(other_rule.id)
  end

  test "rule writes require write scope" do
    post apply_api_v1_rule_url(@rule), headers: api_headers(@api_key)
    assert_response :forbidden

    post apply_all_api_v1_rules_url, headers: api_headers(@api_key)
    assert_response :forbidden

    delete destroy_all_api_v1_rules_url, headers: api_headers(@api_key)
    assert_response :forbidden
    assert Rule.exists?(@rule.id)
  end

  test "cannot apply another family's rule" do
    other_rule = other_family_rule(active: false)

    post apply_api_v1_rule_url(other_rule), headers: api_headers(write_key)

    assert_response :not_found
    assert_not other_rule.reload.active?
  end

  private

    def api_key_without_read_scope
      # Valid persisted API keys can only be read/read_write; this intentionally
      # bypasses validations to exercise the runtime insufficient-scope guard.
      ApiKey.new(
        user: @user,
        name: "No Read Key",
        scopes: [],
        display_key: "test_no_read_#{SecureRandom.hex(8)}",
        source: "mobile"
      ).tap { |api_key| api_key.save!(validate: false) }
    end

    def api_headers(api_key)
      { "X-Api-Key" => api_key.plain_key }
    end

    def write_key
      @write_key ||= ApiKey.create!(
        user: @user,
        name: "Test Write Key",
        scopes: [ "read_write" ],
        source: "mobile",
        display_key: "test_write_#{SecureRandom.hex(8)}"
      )
    end

    def other_family_rule(active: true)
      other_family = Family.create!(name: "Other Family", currency: "USD", locale: "en")
      other_family.rules.build(name: "Other", resource_type: "transaction", active: active).tap do |rule|
        rule.conditions.build(condition_type: "transaction_name", operator: "like", value: "other")
        rule.actions.build(action_type: "set_transaction_name", value: "Other")
        rule.save!
      end
    end
end
