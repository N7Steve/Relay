require "test_helper"

class EnableBankingItemTest < ActiveSupport::TestCase
  setup do
    @item = EnableBankingItem.new(
      family: families(:dylan_family),
      name: "Test",
      country_code: "DE",
      application_id: "app",
      client_certificate: "cert"
    )
  end

  test "completing authorization clears a reconnect flag set while the provider creates the session" do
    @item.save!
    provider = mock
    @item.stubs(:enable_banking_provider).returns(provider)
    provider.expects(:create_session).with do |arguments|
      EnableBankingItem.find(@item.id).update!(status: :requires_update)
      arguments == { code: "callback-code" }
    end.returns(session_id: "new-session", accounts: [])

    @item.complete_authorization(code: "callback-code")

    assert @item.reload.session_valid?
    assert @item.good?
    assert_not @item.needs_authorization?
  end

  test "access confirmation cannot clear a newer provider rejection" do
    @item.assign_attributes(session_id: "session", status: :requires_update)
    @item.save!
    checkpoint = @item.updated_at
    travel 1.second do
      EnableBankingItem.find(@item.id).mark_session_for_update!("session")

      assert_not @item.confirm_session_access!("session", checked_at: checkpoint)
      assert @item.reload.requires_update?
    end
  end

  test "renewing consent preserves the source when the provider changes the primary account hash" do
    @item.save!
    account = @item.enable_banking_accounts.create!(uid: "existing-hash", name: "Bank account", currency: "EUR")
    @item.enable_banking_accounts.create!(uid: "new-primary", name: "Unlinked duplicate", currency: "EUR")
    source = @item.family.bank_evidence_sources.create!(name: "Bank account", currency: "EUR", enable_banking_account: account)
    provider = mock
    @item.stubs(:enable_banking_provider).returns(provider)
    provider.expects(:create_session).returns(
      session_id: "new-session",
      accounts: [
        { uid: "33333333-3333-3333-3333-333333333333", identification_hash: "new-primary",
          identification_hashes: [ "existing-hash" ], currency: "EUR" }
      ]
    )

    assert_no_difference "EnableBankingAccount.count" do
      @item.complete_authorization(code: "callback-code")
    end

    assert_equal account.id, source.reload.enable_banking_account_id
    assert_equal "33333333-3333-3333-3333-333333333333", account.reload.api_account_id
    assert_equal "existing-hash", account.uid
    assert_includes account.identification_hashes, "new-primary"
  end

  test "a shared alternative hash cannot override the primary hash of a different account" do
    @item.save!
    linked = @item.enable_banking_accounts.create!(
      uid: "payroll-hash", identification_hashes: [ "shared-hash" ], name: "Payroll", currency: "EUR"
    )
    @item.family.bank_evidence_sources.create!(name: "Payroll", currency: "EUR", enable_banking_account: linked)
    unlinked = @item.enable_banking_accounts.create!(uid: "mortgage-hash", name: "Mortgage", currency: "EUR")

    assert_equal unlinked, @item.find_session_account({ identification_hash: "mortgage-hash", identification_hashes: [ "shared-hash" ] })
  end

  test "renewal recovers a row saved under the other account's primary hash" do
    @item.save!
    personal = @item.enable_banking_accounts.create!(
      uid: "joint-hash", name: "Personal", currency: "EUR", identification_hashes: %w[shared-hash personal-hash],
      raw_payload: { identification_hash: "personal-hash" }
    )
    source = @item.family.bank_evidence_sources.create!(name: "Personal", currency: "EUR", enable_banking_account: personal)
    provider = mock
    @item.stubs(:enable_banking_provider).returns(provider)
    provider.expects(:create_session).returns(
      session_id: "renewed-consent",
      accounts: [
        { uid: "11111111-1111-1111-1111-111111111111", identification_hash: "joint-hash", identification_hashes: [ "shared-hash" ] },
        { uid: "22222222-2222-2222-2222-222222222222", identification_hash: "personal-hash", identification_hashes: [ "shared-hash" ] }
      ]
    )

    assert_difference "EnableBankingAccount.count", 1 do
      @item.complete_authorization(code: "callback-code")
    end

    assert_equal personal.id, source.reload.enable_banking_account_id
    assert_equal "personal-hash", personal.reload.uid
    assert_equal "22222222-2222-2222-2222-222222222222", personal.api_account_id
    assert_not @item.enable_banking_accounts.find_by!(uid: "joint-hash").linked_to_evidence?
  end

  test "select_auth_method prefers REDIRECT over DECOUPLED and EMBEDDED" do
    aspsp = {
      auth_methods: [
        { name: "decoupled_app", approach: "DECOUPLED" },
        { name: "redirect_web", approach: "REDIRECT" },
        { name: "embedded_form", approach: "EMBEDDED" }
      ]
    }.with_indifferent_access

    selected = @item.send(:select_auth_method, aspsp, "personal")

    assert_equal "redirect_web", selected[:name]
    assert_equal "REDIRECT", selected[:approach]
  end

  test "select_auth_method falls back to DECOUPLED when no REDIRECT exists" do
    aspsp = {
      auth_methods: [
        { name: "embedded_form", approach: "EMBEDDED" },
        { name: "decoupled_app", approach: "DECOUPLED" }
      ]
    }.with_indifferent_access

    selected = @item.send(:select_auth_method, aspsp, "personal")

    assert_equal "decoupled_app", selected[:name]
    assert_equal "DECOUPLED", selected[:approach]
  end

  test "select_auth_method filters by psu_type when methods declare one" do
    aspsp = {
      auth_methods: [
        { name: "business_redirect", approach: "REDIRECT", psu_type: "business" },
        { name: "personal_decoupled", approach: "DECOUPLED", psu_type: "personal" }
      ]
    }.with_indifferent_access

    selected = @item.send(:select_auth_method, aspsp, "personal")

    assert_equal "personal_decoupled", selected[:name]
  end

  test "select_auth_method ignores hidden methods" do
    aspsp = {
      auth_methods: [
        { name: "hidden_redirect", approach: "REDIRECT", hidden_method: true },
        { name: "decoupled_app", approach: "DECOUPLED" }
      ]
    }.with_indifferent_access

    selected = @item.send(:select_auth_method, aspsp, "personal")

    assert_equal "decoupled_app", selected[:name]
  end

  test "select_auth_method returns nil when no auth methods present" do
    assert_nil @item.send(:select_auth_method, { auth_methods: [] }.with_indifferent_access, "personal")
  end

  test "select_auth_method returns nil when every method is hidden" do
    aspsp = {
      auth_methods: [
        { name: "hidden_a", approach: "REDIRECT", hidden_method: true },
        { name: "hidden_b", approach: "DECOUPLED", hidden_method: true }
      ]
    }.with_indifferent_access

    # All methods hidden -> fall back to the ASPSP default rather than forcing one.
    assert_nil @item.send(:select_auth_method, aspsp, "personal")
  end

  test "reconcile_session_expiry! updates session_expires_at from access.valid_until" do
    @item.session_id = "sess"
    @item.session_expires_at = 1.day.from_now
    @item.save!
    new_expiry = 60.days.from_now.change(usec: 0)

    @item.reconcile_session_expiry!({ access: { valid_until: new_expiry.iso8601 } })

    assert_equal new_expiry.to_i, @item.reload.session_expires_at.to_i
  end

  test "reconcile_session_expiry! is a no-op when valid_until is missing" do
    @item.session_id = "sess"
    original = 1.day.from_now.change(usec: 0)
    @item.session_expires_at = original
    @item.save!

    @item.reconcile_session_expiry!({ access: {} })

    assert_equal original.to_i, @item.reload.session_expires_at.to_i
  end

  test "parse_session_expiry falls back to the configured consent_days when valid_until is missing" do
    original = Rails.configuration.x.enable_banking.consent_days
    Rails.configuration.x.enable_banking.consent_days = 120

    travel_to Time.zone.parse("2026-01-01 12:00:00") do
      expiry = @item.send(:parse_session_expiry, { access: {} })

      assert_equal 120.days.from_now.to_i, expiry.to_i
    end
  ensure
    Rails.configuration.x.enable_banking.consent_days = original
  end

  test "parse_session_expiry prefers the requested consent duration over the configured ceiling when valid_until is missing" do
    original = Rails.configuration.x.enable_banking.consent_days
    Rails.configuration.x.enable_banking.consent_days = 180

    travel_to Time.zone.parse("2026-01-01 12:00:00") do
      accepted_valid_until = 60.days.from_now
      @item.requested_consent_valid_until = accepted_valid_until

      expiry = @item.send(:parse_session_expiry, { access: {} })

      assert_equal accepted_valid_until.to_i, expiry.to_i
    end
  ensure
    Rails.configuration.x.enable_banking.consent_days = original
  end

  test "with_stale_psu_ip matches items whose session has expired" do
    expired = EnableBankingItem.create!(
      family: families(:dylan_family), name: "Expired", country_code: "DE",
      application_id: "app", client_certificate: "cert",
      last_psu_ip: "1.2.3.4", session_id: "sess", session_expires_at: 1.day.ago
    )

    assert_includes EnableBankingItem.with_stale_psu_ip, expired
  end

  test "with_stale_psu_ip excludes items with a still-valid session" do
    active = EnableBankingItem.create!(
      family: families(:dylan_family), name: "Active", country_code: "DE",
      application_id: "app", client_certificate: "cert",
      last_psu_ip: "1.2.3.4", session_id: "sess", session_expires_at: 1.day.from_now
    )

    assert_not_includes EnableBankingItem.with_stale_psu_ip, active
  end

  test "with_stale_psu_ip matches abandoned authorizations once the configured window elapses" do
    abandoned = EnableBankingItem.create!(
      family: families(:dylan_family), name: "Abandoned", country_code: "DE",
      application_id: "app", client_certificate: "cert", last_psu_ip: "1.2.3.4"
    )
    abandoned.update_column(:updated_at, (Rails.configuration.x.enable_banking.consent_days + 1).days.ago)

    assert_includes EnableBankingItem.with_stale_psu_ip, abandoned
  end

  test "with_stale_psu_ip matches abandoned authorizations whose accepted consent duration has passed, even before the configured window elapses" do
    abandoned = EnableBankingItem.create!(
      family: families(:dylan_family), name: "Abandoned short consent", country_code: "DE",
      application_id: "app", client_certificate: "cert", last_psu_ip: "1.2.3.4",
      requested_consent_valid_until: 1.day.ago
    )

    assert_includes EnableBankingItem.with_stale_psu_ip, abandoned
  end

  test "with_stale_psu_ip excludes abandoned authorizations whose accepted consent duration hasn't passed yet" do
    abandoned = EnableBankingItem.create!(
      family: families(:dylan_family), name: "Abandoned still within consent", country_code: "DE",
      application_id: "app", client_certificate: "cert", last_psu_ip: "1.2.3.4",
      requested_consent_valid_until: 1.day.from_now
    )
    abandoned.update_column(:updated_at, (Rails.configuration.x.enable_banking.consent_days + 1).days.ago)

    assert_not_includes EnableBankingItem.with_stale_psu_ip, abandoned
  end

  test "with_stale_psu_ip excludes items without a stored last_psu_ip" do
    clean = EnableBankingItem.create!(
      family: families(:dylan_family), name: "Clean", country_code: "DE",
      application_id: "app", client_certificate: "cert",
      session_id: "sess", session_expires_at: 1.day.ago
    )

    assert_not_includes EnableBankingItem.with_stale_psu_ip, clean
  end

  test "revoke_session clears last_psu_ip along with the session" do
    item = EnableBankingItem.create!(
      family: families(:dylan_family), name: "Revoked", country_code: "DE",
      application_id: "app", client_certificate: "cert",
      last_psu_ip: "1.2.3.4", session_id: "sess", session_expires_at: 1.day.from_now,
      authorization_id: "auth"
    )
    provider = mock("enable_banking_provider")
    provider.expects(:delete_session).with(session_id: "sess")
    item.stubs(:enable_banking_provider).returns(provider)

    item.revoke_session
    item.reload

    assert_nil item.session_id
    assert_nil item.session_expires_at
    assert_nil item.authorization_id
    assert_nil item.last_psu_ip
  end

  test "revoke_session clears last_psu_ip even when the provider raises" do
    item = EnableBankingItem.create!(
      family: families(:dylan_family), name: "Revoked despite provider error", country_code: "DE",
      application_id: "app", client_certificate: "cert",
      last_psu_ip: "1.2.3.4", session_id: "sess", session_expires_at: 1.day.from_now,
      authorization_id: "auth"
    )
    provider = mock("enable_banking_provider")
    provider.expects(:delete_session).with(session_id: "sess")
      .raises(Provider::EnableBanking::EnableBankingError.new("boom"))
    item.stubs(:enable_banking_provider).returns(provider)

    item.revoke_session
    item.reload

    assert_nil item.session_id
    assert_nil item.session_expires_at
    assert_nil item.authorization_id
    assert_nil item.last_psu_ip
  end
end
