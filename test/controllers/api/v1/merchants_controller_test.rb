# frozen_string_literal: true

require "test_helper"

class Api::V1::MerchantsControllerTest < ActionDispatch::IntegrationTest
  setup do
    @user = users(:family_admin)
    @other_family_user = users(:empty)

    assert_not_equal @user.family_id, @other_family_user.family_id,
      "Test setup error: @other_family_user must belong to a different family"

    @user.api_keys.active.destroy_all

    @oauth_app = Doorkeeper::Application.create!(
      name: "Test App",
      redirect_uri: "https://example.com/callback",
      scopes: "read"
    )

    @access_token = Doorkeeper::AccessToken.create!(
      application: @oauth_app,
      resource_owner_id: @user.id,
      scopes: "read"
    )

    @merchant = @user.family.merchants.first || @user.family.merchants.create!(
      name: "Test Merchant"
    )
  end

  # Index action tests
  test "index requires authentication" do
    get api_v1_merchants_url

    assert_response :unauthorized
  end

  test "index returns user's family merchants successfully" do
    get api_v1_merchants_url, headers: auth_headers

    assert_response :success

    merchants = JSON.parse(response.body)
    assert_kind_of Array, merchants
    assert_not_empty merchants

    merchant = merchants.first
    assert merchant.key?("id")
    assert merchant.key?("name")
    assert merchant.key?("created_at")
    assert merchant.key?("updated_at")
    assert merchant.key?("logo_url")
  end

  test "index supplies the family custom merchant logo" do
    customization = @user.family.merchant_customizations.create!(merchant: @merchant)
    file_fixture("profile_image.png").open("rb") do |image|
      customization.custom_logo.attach(io: image, filename: "logo.png", content_type: "image/png")
    end

    get api_v1_merchants_url, headers: auth_headers

    assert_response :success
    merchant = JSON.parse(response.body).find { |m| m["id"] == @merchant.id }
    assert_match %r{\A/rails/active_storage/representations/proxy/}, merchant["logo_url"]
  end

  test "index does not return merchants from other families" do
    other_merchant = @other_family_user.family.merchants.create!(name: "Other Merchant")

    get api_v1_merchants_url, headers: auth_headers

    assert_response :success
    merchants = JSON.parse(response.body)
    merchant_ids = merchants.map { |m| m["id"] }

    assert_includes merchant_ids, @merchant.id
    assert_not_includes merchant_ids, other_merchant.id
  end

  # Show action tests
  test "show requires authentication" do
    get api_v1_merchant_url(@merchant)

    assert_response :unauthorized
  end

  test "show returns merchant successfully" do
    get api_v1_merchant_url(@merchant), headers: auth_headers

    assert_response :success

    merchant = JSON.parse(response.body)
    assert_equal @merchant.id, merchant["id"]
    assert_equal @merchant.name, merchant["name"]
  end

  test "show returns 404 for non-existent merchant" do
    get api_v1_merchant_url(id: SecureRandom.uuid), headers: auth_headers

    assert_response :not_found
  end

  test "show returns 404 for merchant from another family" do
    other_merchant = @other_family_user.family.merchants.create!(name: "Other Merchant")

    get api_v1_merchant_url(other_merchant), headers: auth_headers

    assert_response :not_found
  end

  # Create (CSV import) action tests
  test "create requires authentication" do
    post api_v1_merchants_url, params: { file: csv_file("name\nNew Merchant") }

    assert_response :unauthorized
  end

  test "create rejects read-only api key" do
    post api_v1_merchants_url,
      params: { file: csv_file("name\nNew Merchant") },
      headers: api_headers(read_only_api_key)

    assert_response :forbidden
  end

  test "create imports merchants from csv" do
    csv_content = "name,color,website_url\nImported Merchant,#ff0000,https://example.com\nAnother Merchant,,"

    assert_difference "@user.family.merchants.count", 2 do
      post api_v1_merchants_url,
        params: { file: csv_file(csv_content) },
        headers: api_headers(read_write_api_key)
    end

    assert_response :created
    body = JSON.parse(response.body)
    assert_equal 2, body["imported"]
    assert_equal 0, body["skipped"]
    assert_equal 2, body["merchants"].length

    imported = body["merchants"].find { |m| m["name"] == "Imported Merchant" }
    assert imported.present?
    assert imported["id"].present?
    assert_equal "FamilyMerchant", imported["type"]
  end

  test "create skips duplicate merchant names" do
    csv_content = "name\n#{@merchant.name}\nBrand New Merchant"

    assert_difference "@user.family.merchants.count", 1 do
      post api_v1_merchants_url,
        params: { file: csv_file(csv_content) },
        headers: api_headers(read_write_api_key)
    end

    assert_response :created
    body = JSON.parse(response.body)
    assert_equal 1, body["imported"]
    assert_equal 1, body["skipped"]
  end

  test "create returns 422 when file is missing" do
    post api_v1_merchants_url, headers: api_headers(read_write_api_key)

    assert_response :unprocessable_entity
    body = JSON.parse(response.body)
    assert_equal "missing_file", body["error"]
  end

  test "create returns 422 when csv is missing name column" do
    csv_content = "color,website_url\n#ff0000,https://example.com"

    post api_v1_merchants_url,
      params: { file: csv_file(csv_content) },
      headers: api_headers(read_write_api_key)

    assert_response :unprocessable_entity
    body = JSON.parse(response.body)
    assert_equal "missing_column", body["error"]
  end

  test "create returns 422 for invalid file type" do
    file = Rack::Test::UploadedFile.new(
      StringIO.new("not a csv"),
      "application/pdf",
      true,
      original_filename: "merchants.pdf"
    )

    post api_v1_merchants_url,
      params: { file: file },
      headers: api_headers(read_write_api_key)

    assert_response :unprocessable_entity
    body = JSON.parse(response.body)
    assert_equal "invalid_file_type", body["error"]
  end

  # Single create, edit, delete and merge (classic family merchants settings)

  test "create adds one merchant from a merchant payload" do
    assert_difference -> { @user.family.merchants.count }, 1 do
      post "/api/v1/merchants",
        params: { merchant: { name: "Corner Shop", color: "#4da568", website_url: "corner.example" } },
        headers: api_headers(read_write_api_key)
    end

    assert_response :created
    body = response.parsed_body
    assert_equal "Corner Shop", body["name"]
    assert_equal "#4da568", body["color"]
  end

  test "create returns 422 for a duplicate name" do
    post "/api/v1/merchants",
      params: { merchant: { name: merchants(:netflix).name } },
      headers: api_headers(read_write_api_key)

    assert_response :unprocessable_entity
  end

  test "update edits a family merchant" do
    merchant = merchants(:netflix)

    patch "/api/v1/merchants/#{merchant.id}",
      params: { merchant: { name: "Netflix ES", color: "#e99537" } },
      headers: api_headers(read_write_api_key)

    assert_response :success
    assert_equal "Netflix ES", merchant.reload.name
    assert_equal "#e99537", merchant.color
  end

  test "update requires write scope" do
    patch "/api/v1/merchants/#{merchants(:netflix).id}",
      params: { merchant: { name: "Nope" } },
      headers: api_headers(read_only_api_key)

    assert_response :forbidden
  end

  test "update returns 404 for another family's merchant" do
    foreign = FamilyMerchant.create!(family: families(:empty), name: "Foreign shop")

    patch "/api/v1/merchants/#{foreign.id}",
      params: { merchant: { name: "Hijacked" } },
      headers: api_headers(read_write_api_key)

    assert_response :not_found
    assert_equal "Foreign shop", foreign.reload.name
  end

  test "destroy deletes a family merchant" do
    merchant = FamilyMerchant.create!(family: @user.family, name: "Temporary shop")

    delete "/api/v1/merchants/#{merchant.id}", headers: api_headers(read_write_api_key)

    assert_response :no_content
    assert_not Merchant.exists?(merchant.id)
  end

  test "merge moves transactions to the target merchant" do
    source = merchants(:amazon)
    target = merchants(:netflix)
    transaction = @user.family.transactions.where(merchant: source).first
    assert transaction, "fixture transaction with the merchant expected"

    post "/api/v1/merchants/merge",
      params: { target_id: target.id, source_ids: [ source.id ] },
      headers: api_headers(read_write_api_key)

    assert_response :success
    assert_equal 1, response.parsed_body["merged_count"]
    assert_equal target.id, transaction.reload.merchant_id
  end

  test "merge rejects an unknown target" do
    post "/api/v1/merchants/merge",
      params: { target_id: SecureRandom.uuid, source_ids: [ merchants(:amazon).id ] },
      headers: api_headers(read_write_api_key)

    assert_response :unprocessable_entity
  end

  private

    def auth_headers
      { "Authorization" => "Bearer #{@access_token.token}" }
    end

    def read_write_api_key
      @read_write_api_key ||= ApiKey.create!(
        user: @user,
        name: "Test RW Key",
        key: ApiKey.generate_secure_key,
        scopes: %w[read_write],
        source: "web"
      )
    end

    def read_only_api_key
      @read_only_api_key ||= ApiKey.create!(
        user: @user,
        name: "Test RO Key",
        key: ApiKey.generate_secure_key,
        scopes: %w[read],
        source: "mobile"
      )
    end

    def api_headers(api_key)
      { "X-Api-Key" => api_key.plain_key }
    end

    def csv_file(content, filename: "merchants.csv")
      uploaded_file(filename: filename, content_type: "text/csv", content: content)
    end
end
