# frozen_string_literal: true

require "test_helper"
require "openssl"

class EnableBankingItemsControllerTest < ActionDispatch::IntegrationTest
  setup do
    sign_in users(:family_admin)
    @family = families(:dylan_family)
    @item = @family.enable_banking_items.create!(
      name: "Test Connection",
      country_code: "DE",
      application_id: "test_app_id",
      client_certificate: OpenSSL::PKey::RSA.new(2048).to_pem
    )
  end

  test "select_bank exposes ASPSP BIC in the searchable data attribute" do
    Provider::EnableBanking.any_instance.stubs(:get_aspsps).returns(
      aspsps: [
        {
          name: "ING-DiBa AG",
          country: "DE",
          bic: "INGDDEFF",
          beta: false,
          psu_types: [ "personal" ],
          auth_methods: [ { approach: "REDIRECT" } ]
        }
      ]
    )

    get select_bank_enable_banking_item_url(@item)

    assert_response :success
    haystack = @response.body[/data-bank-search="([^"]*)"/, 1]
    assert haystack, "Expected list items to render a data-bank-search attribute the client filter reads from"
    assert_includes haystack, "ingddeff",
      "Expected the searchable data attribute to include the BIC so users can find banks by BIC code"
    assert_includes haystack, "ing-diba ag",
      "Expected the searchable data attribute to still include the bank name (existing name-search behavior)"
  end

  # Redirecting back to Bank sync would collapse the open connection row.
  test "sync from the panel re-renders the panel in place" do
    post sync_enable_banking_item_url(@item, source: "panel"), as: :turbo_stream

    assert_turbo_stream action: "replace", target: "enable_banking-providers-panel"
    assert_includes response.body, I18n.t("settings.providers.sync_provider_in_progress")
    assert @item.reload.syncing?
  end

  # The Accounts page's Sync button posts here too, without the panel's source.
  test "sync from the Accounts page goes back to it" do
    post sync_enable_banking_item_url(@item),
         headers: { "Accept" => "text/vnd.turbo-stream.html, text/html, application/xhtml+xml", "Referer" => accounts_url }

    assert_redirected_to accounts_url
  end

  test "invalid create outside a frame redirects to the providers page with a 303" do
    assert_no_difference "EnableBankingItem.count" do
      post enable_banking_items_url, params: { enable_banking_item: { country_code: "", application_id: "" } }
    end

    assert_response :see_other
    assert_redirected_to settings_providers_path
    assert_match "can't be blank", flash[:alert]
  end

  test "invalid update outside a frame redirects to the providers page with a 303" do
    patch enable_banking_item_url(@item), params: { enable_banking_item: { country_code: "" } }

    assert_response :see_other
    assert_redirected_to settings_providers_path
    assert_match "can't be blank", flash[:alert]
    assert_equal "DE", @item.reload.country_code
  end

  # Redirecting back to Bank sync collapses the open connection row.
  test "update from the page re-renders the panel in place" do
    patch enable_banking_item_url(@item),
          params: { enable_banking_item: { name: "Renamed Connection" } },
          as: :turbo_stream

    assert_turbo_stream action: "replace", target: "enable_banking-providers-panel"
    assert_includes response.body, %(id="enable_banking-providers-panel")
    assert_equal "Renamed Connection", @item.reload.name
  end

  test "invalid create from the page shows the error in the panel" do
    post enable_banking_items_url,
         params: { enable_banking_item: { country_code: "", application_id: "" } },
         as: :turbo_stream

    assert_turbo_stream status: :unprocessable_entity, action: "replace", target: "enable_banking-providers-panel"
    assert_includes response.body, ERB::Util.html_escape("can't be blank")
  end

  test "authorize no longer blocks decoupled banks and proceeds to the hosted auth page" do
    Provider::EnableBanking.any_instance.stubs(:get_aspsps).returns(
      aspsps: [
        {
          name: "VR Bank in Holstein",
          country: "DE",
          psu_types: [ "personal" ],
          auth_methods: [ { name: "decoupled_app", approach: "DECOUPLED" } ]
        }
      ]
    )
    Provider::EnableBanking.any_instance.stubs(:start_authorization).returns(
      url: "https://api.enablebanking.com/auth/redirect/abc",
      authorization_id: "auth_1"
    )

    post authorize_enable_banking_item_url(@item),
         params: { aspsp_name: "VR Bank in Holstein", psu_type: "personal" }

    assert_redirected_to "https://api.enablebanking.com/auth/redirect/abc"
    assert_nil flash[:alert]
    assert_equal "DECOUPLED", @item.reload.aspsp_auth_approach
  end

  test "callback stores session and bank accounts without creating Relay accounts or AccountProviders" do
    Provider::EnableBanking.any_instance.stubs(:create_session).returns(
      session_id: "new-session-id",
      access: { valid_until: 60.days.from_now.iso8601 },
      accounts: [
        {
          uid: "11111111-1111-1111-1111-111111111111",
          identification_hash: "hash-new-1",
          name: "Cuenta BBVA",
          currency: "EUR",
          account_id: { iban: "ES1201820001000000000001" }
        }
      ]
    )

    assert_no_difference [ "Account.count", "AccountProvider.count" ] do
      get callback_enable_banking_items_url, params: { code: "auth-code", state: @item.id }
    end

    assert_redirected_to "/settings?section=bank_evidence&bank_item=#{@item.id}&bank_authorized=1"
    assert_equal "new-session-id", @item.reload.session_id
    assert_equal 1, @item.enable_banking_accounts.count
    assert_not @item.syncing?, "new connection waits for user to associate a bank account before syncing"
  end

  test "callback renews two linked accounts that share an alternative identification hash" do
    @item.update!(session_id: "expired-consent", status: :requires_update)
    payroll = @item.enable_banking_accounts.create!(
      uid: "payroll-hash", identification_hashes: %w[payroll-hash shared-hash], name: "Payroll", currency: "EUR"
    )
    mortgage = @item.enable_banking_accounts.create!(
      uid: "mortgage-hash", identification_hashes: %w[mortgage-hash shared-hash], name: "Mortgage", currency: "EUR"
    )
    payroll_source = @family.bank_evidence_sources.create!(name: "Payroll", currency: "EUR", enable_banking_account: payroll)
    mortgage_source = @family.bank_evidence_sources.create!(name: "Mortgage", currency: "EUR", enable_banking_account: mortgage)
    payroll_id = "11111111-1111-1111-1111-111111111111"
    mortgage_id = "22222222-2222-2222-2222-222222222222"
    Provider::EnableBanking.any_instance.stubs(:create_session).returns(
      session_id: "renewed-consent",
      accounts: [
        { uid: payroll_id, identification_hash: "payroll-hash", identification_hashes: %w[payroll-hash shared-hash], currency: "EUR" },
        { uid: mortgage_id, identification_hash: "mortgage-hash", identification_hashes: %w[mortgage-hash shared-hash], currency: "EUR" }
      ]
    )

    assert_no_difference "EnableBankingAccount.count" do
      get callback_enable_banking_items_url, params: { code: "auth-code", state: @item.id }
    end

    assert_redirected_to "/settings?section=bank_evidence&bank_item=#{@item.id}&bank_authorized=1"
    assert_equal "renewed-consent", @item.reload.session_id
    assert @item.good?
    assert @item.syncing?
    assert_equal payroll_id, payroll_source.reload.enable_banking_account.api_account_id
    assert_equal mortgage_id, mortgage_source.reload.enable_banking_account.api_account_id
  end

  test "callback adds separate accounts when a new consent returns a shared alternative hash" do
    Provider::EnableBanking.any_instance.stubs(:create_session).returns(
      session_id: "new-consent",
      accounts: [
        { uid: "11111111-1111-1111-1111-111111111111", identification_hash: "joint-hash", identification_hashes: [ "shared-hash" ] },
        { uid: "22222222-2222-2222-2222-222222222222", identification_hash: "personal-hash", identification_hashes: [ "shared-hash" ] }
      ]
    )

    assert_difference "EnableBankingAccount.count", 2 do
      get callback_enable_banking_items_url, params: { code: "auth-code", state: @item.id }
    end

    assert_redirected_to "/settings?section=bank_evidence&bank_item=#{@item.id}&bank_authorized=1"
    assert_equal %w[joint-hash personal-hash], @item.enable_banking_accounts.order(:uid).pluck(:uid)
  end
end
