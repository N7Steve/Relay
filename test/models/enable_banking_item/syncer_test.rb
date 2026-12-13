require "test_helper"

class EnableBankingItem::SyncerTest < ActiveSupport::TestCase
  setup do
    @item = EnableBankingItem.create!(
      family: families(:dylan_family),
      name: "Test",
      country_code: "DE",
      application_id: "app",
      client_certificate: "cert",
      session_id: "sess",
      session_expires_at: 1.day.ago, # expired
      status: :good
    )
  end

  test "expired session marks requires_update and fails the sync with diagnostics" do
    Setting.stubs(:external_bank_sync_enabled).returns(true)
    sync = Sync.create!(syncable: @item)

    sync.perform

    assert @item.reload.requires_update?
    assert sync.reload.failed?
    assert_equal I18n.t("enable_banking_items.errors.session_invalid"), sync.error
    assert_equal 1, sync.sync_stats["total_errors"]
    assert_equal "failed", sync.sync_stats["outcome"]
  end
end
