require "test_helper"

class EnableBankingAccountTest < ActiveSupport::TestCase
  setup do
    @family = families(:dylan_family)
    @item = EnableBankingItem.create!(
      family: @family,
      name: "Test EB",
      country_code: "FR",
      application_id: "app_id",
      client_certificate: "cert"
    )
    @account = EnableBankingAccount.create!(
      enable_banking_item: @item,
      name: "Mon compte",
      uid: "hash_abc123",
      currency: "EUR"
    )
  end

  # suggested_account_type / suggested_subtype mapping
  test "suggests Depository checking for CACC" do
    @account.update!(account_type: "CACC")
    assert_equal "Depository", @account.suggested_account_type
    assert_equal "checking", @account.suggested_subtype
  end

  test "suggests Depository savings for SVGS" do
    @account.update!(account_type: "SVGS")
    assert_equal "Depository", @account.suggested_account_type
    assert_equal "savings", @account.suggested_subtype
  end

  test "suggests CreditCard for CARD" do
    @account.update!(account_type: "CARD")
    assert_equal "CreditCard", @account.suggested_account_type
    assert_equal "credit_card", @account.suggested_subtype
  end

  test "suggests Loan for LOAN" do
    @account.update!(account_type: "LOAN")
    assert_equal "Loan", @account.suggested_account_type
    assert_nil @account.suggested_subtype
  end

  test "suggests Loan mortgage for MORT" do
    @account.update!(account_type: "MORT")
    assert_equal "Loan", @account.suggested_account_type
    assert_equal "mortgage", @account.suggested_subtype
  end

  test "returns nil for OTHR" do
    @account.update!(account_type: "OTHR")
    assert_nil @account.suggested_account_type
    assert_nil @account.suggested_subtype
  end

  test "suggests Depository savings for MOMA and ONDP" do
    @account.update!(account_type: "MOMA")
    assert_equal "Depository", @account.suggested_account_type
    assert_equal "savings", @account.suggested_subtype

    @account.update!(account_type: "ONDP")
    assert_equal "Depository", @account.suggested_account_type
    assert_equal "savings", @account.suggested_subtype
  end

  test "suggests Depository checking for NREX, TAXE, and TRAS" do
    @account.update!(account_type: "NREX")
    assert_equal "Depository", @account.suggested_account_type
    assert_equal "checking", @account.suggested_subtype

    @account.update!(account_type: "TAXE")
    assert_equal "Depository", @account.suggested_account_type
    assert_equal "checking", @account.suggested_subtype

    @account.update!(account_type: "TRAS")
    assert_equal "Depository", @account.suggested_account_type
    assert_equal "checking", @account.suggested_subtype
  end

  test "returns nil when account_type is blank" do
    @account.update!(account_type: nil)
    assert_nil @account.suggested_account_type
    assert_nil @account.suggested_subtype
  end

  test "is case insensitive for account type mapping" do
    @account.update!(account_type: "svgs")
    assert_equal "Depository", @account.suggested_account_type
    assert_equal "savings", @account.suggested_subtype
  end

  # upsert_enable_banking_snapshot! stores new fields
  test "stores product from snapshot" do
    @account.upsert_enable_banking_snapshot!({
      uid: "hash_abc123",
      identification_hash: "hash_abc123",
      currency: "EUR",
      cash_account_type: "SVGS",
      product: "Livret A"
    })
    assert_equal "Livret A", @account.reload.product
  end

  test "stores identification_hashes from snapshot" do
    @account.upsert_enable_banking_snapshot!({
      uid: "uid_uuid_123",
      identification_hash: "hash_abc123",
      identification_hashes: [ "hash_abc123", "hash_old456" ],
      currency: "EUR",
      cash_account_type: "CACC"
    })
    reloaded_account = @account.reload
    assert_includes reloaded_account.identification_hashes, "hash_abc123"
    assert_includes reloaded_account.identification_hashes, "hash_old456"
  end

  test "stores credit_limit from snapshot" do
    @account.upsert_enable_banking_snapshot!({
      uid: "uid_uuid_123",
      identification_hash: "hash_abc123",
      currency: "EUR",
      cash_account_type: "CARD",
      credit_limit: { amount: "2000.00", currency: "EUR" }
    })
    assert_equal 2000.00, @account.reload.credit_limit.to_f
  end

  test "stores account_servicer bic in institution_metadata" do
    @account.upsert_enable_banking_snapshot!({
      uid: "uid_uuid_123",
      identification_hash: "hash_abc123",
      currency: "EUR",
      cash_account_type: "CACC",
      account_servicer: { bic_fi: "BOURFRPPXXX", name: "Boursobank" }
    })
    metadata = @account.reload.institution_metadata
    assert_equal "BOURFRPPXXX", metadata["bic"]
    assert_equal "Boursobank", metadata["servicer_name"]
  end

  test "stores empty identification_hashes when not in snapshot" do
    @account.upsert_enable_banking_snapshot!({
      uid: "uid_uuid_123",
      identification_hash: "hash_abc123",
      currency: "EUR",
      cash_account_type: "CACC"
    })
    assert_equal [], @account.reload.identification_hashes
  end

  test "attach_to_account! creates or reuses a BankEvidence::Source without touching the Relay ledger" do
    relay_account = @family.accounts.create!(
      name: "Checking",
      owner: users(:family_admin),
      balance: 500,
      currency: "EUR",
      accountable: Depository.new
    )

    source = @account.attach_to_account!(relay_account, owner: users(:family_admin))
    assert_equal relay_account.id, source.account_id
    assert_equal @account.id, source.enable_banking_account_id
    assert_not relay_account.reload.linked?
    assert_equal 0, AccountProvider.where(account: relay_account).count

    # Detaching preserves the source and all acquired evidence
    source.ingest!([ { booked_on: "2026-11-02", amount: "5.00", direction: "debit", description: "Coffee" } ],
      submitted_by: nil, channel: "system", origin: "test")
    assert @account.detach_from_evidence!
    assert_nil source.reload.enable_banking_account_id
    assert_equal 1, source.records.count

    # Re-attaching to the same account reuses the existing source and preserves history
    reattached = @account.attach_to_account!(relay_account, owner: users(:family_admin))
    assert_equal source.id, reattached.id
    assert_equal 1, reattached.records.count
  end

  test "a shared bank account feeds a single evidence source across connections" do
    @account.update!(iban: "ES1201820001000000000001")
    joint = @family.accounts.create!(name: "Joint mortgage", balance: 500, currency: "EUR", accountable: Depository.new)
    personal = @family.accounts.create!(name: "Personal", balance: 50, currency: "EUR", accountable: Depository.new)
    source = @account.attach_to_account!(joint)
    second_consent = @family.enable_banking_items.create!(name: "Second consent", country_code: "ES", application_id: "app_id", client_certificate: "cert")
    same_bank_account = second_consent.enable_banking_accounts.create!(
      uid: "joint", name: "Joint", iban: "ES12 0182 0001 0000 0000 0001", currency: "EUR"
    )

    error = assert_raises(ActiveRecord::RecordInvalid) { same_bank_account.attach_to_account!(personal) }

    assert_includes error.record.errors[:enable_banking_account], I18n.t("enable_banking_items.errors.account_iban_already_linked")
    assert_equal source, @account.reload.bank_evidence_source
    assert_nil same_bank_account.reload.bank_evidence_source
  end
end
