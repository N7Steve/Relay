# frozen_string_literal: true

require "test_helper"

class Api::V1::ImportTemplateOperationsTest < ActionDispatch::IntegrationTest
  setup do
    @user = users(:family_admin)
    @key = ApiKey.create!(user: @user, name: "Imports", scopes: %w[read], source: "web", display_key: "imports_#{SecureRandom.hex(12)}")
  end

  test "sample CSV matches the import type and drops the account column for a chosen account" do
    assert_no_difference "Import.count" do
      invoke("get_import_csv_template", type: "TransactionImport")
    end
    assert_response :success, response.body
    body = response.parsed_body
    assert_equal "transaction_sample.csv", body.fetch("filename")
    assert_equal "text/csv", body.fetch("content_type")
    headers = CSV.parse(body.fetch("csv")).first
    assert_includes headers, "date*"
    assert_includes headers, "account"

    invoke("get_import_csv_template", type: "TransactionImport", account_id: accounts(:depository).id)
    assert_response :success, response.body
    assert_not_includes CSV.parse(response.parsed_body.fetch("csv")).first, "account"

    invoke("get_import_csv_template", type: "CategoryImport")
    assert_response :success, response.body
    assert_equal "category_sample.csv", response.parsed_body.fetch("filename")
  end

  test "sample CSV rejects types without one, unknown accounts, members and missing credentials" do
    invoke("get_import_csv_template", type: "QifImport")
    assert_response :unprocessable_entity
    invoke("get_import_csv_template", type: "TransactionImport", account_id: SecureRandom.uuid)
    assert_response :not_found

    @key.update!(user: users(:family_member))
    invoke("get_import_csv_template", type: "TransactionImport")
    assert_response :forbidden

    post "/api/v1/actions/get_import_csv_template", params: { arguments: { type: "TransactionImport" } }, as: :json
    assert_response :unauthorized
  end

  private
    def invoke(name, args)
      post "/api/v1/actions/#{name}", params: { arguments: args }, headers: { "X-Api-Key" => @key.display_key }, as: :json
    end
end
