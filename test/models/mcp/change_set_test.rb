require "test_helper"

class Mcp::ChangeSetTest < ActiveSupport::TestCase
  test "OAuth renewal preserves the proposal but another client or scope cannot take it over" do
    Mcp::Configuration.stubs(:enabled?).returns(true)
    user = users(:family_admin)
    app = Doorkeeper::Application.create!(name: "Batch client", redirect_uri: "https://example.com/callback", scopes: "read read_write")
    first = Doorkeeper::AccessToken.create!(application: app, resource_owner_id: user.id, scopes: "read_write", expires_in: 600)
    access = Api::Access.new(user: user, scopes: first.scopes.to_a, credential: first)
    receipt = Mcp::ChangeSet.stage!(access: access, name: "create_tag", arguments: { name: "Before renewal", idempotency_key: "oauth-before" })
    set = Mcp::ChangeSet.find(receipt[:change_set_id])
    old_review = set.review_token
    first.revoke
    assert set.connection_unavailable?
    fresh = Doorkeeper::AccessToken.create!(application: app, resource_owner_id: user.id, scopes: "read_write", expires_in: 600)
    renewed = Api::Access.new(user: user, scopes: fresh.scopes.to_a, credential: fresh)
    Mcp::ChangeSet.refresh_pending_authority!(access: renewed)
    assert_equal fresh.id, set.reload.authority["credential_id"]
    assert_not set.connection_unavailable?
    assert_raises(Api::Input::Invalid) { set.approve!(actor: user, token: old_review) }
    other_app = Doorkeeper::Application.create!(name: "Different client", redirect_uri: "https://example.com/callback")
    other = Doorkeeper::AccessToken.create!(application: other_app, resource_owner_id: user.id, scopes: "read_write")
    other_access = Api::Access.new(user: user, scopes: other.scopes.to_a, credential: other)
    assert_not Mcp::ChangeSet.same_connection?(set.authority, other_access.delegated_authority)
    limited = Doorkeeper::AccessToken.create!(application: app, resource_owner_id: user.id, scopes: "read")
    limited_access = Api::Access.new(user: user, scopes: limited.scopes.to_a, credential: limited)
    assert_not Mcp::ChangeSet.same_connection?(set.authority, limited_access.delegated_authority)
    set.approve!(actor: user, token: set.review_token)
    set.apply!
    assert_equal "applied", set.reload.status
  end

  test "a verified proposal applies only over the ledger it was verified against" do
    Mcp::Configuration.stubs(:enabled?).returns(true)
    user = users(:family_admin)
    account = Account.create_and_sync({ name: "Verified checking", balance: 100, currency: "USD", accountable_type: "Depository",
      owner: user, family: user.family }, opening_balance_date: 10.days.ago.to_date)
    key = ApiKey.create!(user: user, name: "Agent", scopes: %w[read_write], source: "web", display_key: "verify_#{SecureRandom.hex(12)}")
    access = Api::Access.new(user: user, scopes: key.scopes, credential: key)
    stage = ->(name, idempotency_key) do
      receipt = Mcp::ChangeSet.stage!(access: access, name: "create_transaction", arguments: { account_id: account.id, name: name,
        date: Date.current.iso8601, amount: "10", idempotency_key: idempotency_key })
      Mcp::ChangeSet.find(receipt[:change_set_id])
    end

    set = stage.call("Proposed", "verified-1")
    report = ProposalVerification.new(access: access, change_set: set, targets: [ { "account_id" => account.id, "balance" => "90" } ]).call
    assert report[:balanced]
    assert set.record_verification!(report)
    assert set.verification_current?
    account.entries.create!(name: "Edited meanwhile", date: Date.current, amount: 1, currency: "USD", entryable: Transaction.new)
    assert_equal [ account.id ], set.changed_since_verification

    set.approve!(actor: user, token: set.review_token)
    assert_no_difference -> { account.entries.count } do
      set.apply!
    end
    assert_equal "failed", set.reload.status
    assert_includes set.operations.first["error_message"], "changed after this proposal was verified"

    verified = stage.call("Proposed again", "verified-2")
    verified.record_verification!(ProposalVerification.new(access: access, change_set: verified).call)
    stage.call("Added later", "verified-3")
    assert_not verified.reload.verification_current?, "operations added after the verification make it stale"
    verified.approve!(actor: user, token: verified.review_token)
    assert_difference -> { account.entries.count }, 2 do
      verified.apply!
    end
    assert_equal "applied", verified.reload.status
  end

  test "applying a proposal captures review points and keeps the user's earlier corrections apart from it" do
    Mcp::Configuration.stubs(:enabled?).returns(true)
    user = users(:family_admin)
    account = review_account(user, "Synced checking")
    untouched = review_account(user, "Untouched savings")
    corrected = account.entries.create!(name: "COMPRA 1234", date: 3.days.ago.to_date, amount: 12, currency: "USD", entryable: Transaction.new)
    earlier = Account::ReviewPoint.capture!(account: account, created_by: user, channel: "mcp")
    Account::ReviewPoint.capture!(account: untouched, created_by: user, channel: "mcp")
    corrected.update!(name: "Libros")

    set = stage(user, "create_transaction", account_id: account.id, name: "Synced purchase", date: Date.current.iso8601, amount: "5",
      idempotency_key: "auto-review-1")
    set.approve!(actor: user, token: set.review_token)
    set.apply!

    assert_equal "applied", set.reload.status
    assert_nil set.curation_baseline
    latest = account.review_points.newest_first.first
    assert_equal [ "system", "open" ], [ latest.channel, latest.corrections_status ]
    assert latest.unchanged?
    assert_equal "pending_review", earlier.reload.corrections_status
    changes = earlier.changes(viewer: user)
    assert_equal [ corrected.id ], changes[:modified].map { |row| row[:entry_id] }
    assert_empty changes[:added], "the proposal's own movement is not a correction of the user"
    corrected.update!(name: "Libros de texto")
    assert_equal "Libros", earlier.changes(viewer: user)[:modified].sole[:changes].sole[:after], "pending corrections are kept as they stood"
    assert_equal 1, untouched.review_points.count, "an account the proposal did not touch keeps its open point"

    Account::ReviewPoint.capture!(account: account, created_by: user, channel: "mcp", corrections_reviewed: true)
    assert_equal "reviewed", earlier.reload.corrections_status
    assert_equal "reviewed", latest.reload.corrections_status
  end

  test "a review point staged in the proposal uses the state before it and is not duplicated" do
    Mcp::Configuration.stubs(:enabled?).returns(true)
    user = users(:family_admin)
    account = review_account(user, "Manually reviewed checking")
    renamed = account.entries.create!(name: "TRANSF 99", date: 2.days.ago.to_date, amount: 30, currency: "USD", entryable: Transaction.new)
    earlier = Account::ReviewPoint.capture!(account: account, created_by: user, channel: "mcp")

    stage(user, "update_transaction", transaction_id: renamed.entryable_id, name: "Alquiler", idempotency_key: "manual-review-1")
    set = stage(user, "create_review_point", account_id: account.id, idempotency_key: "manual-review-2")
    set.approve!(actor: user, token: set.review_token)
    set.apply!

    assert_equal "applied", set.reload.status
    assert_equal 2, account.review_points.count, "no automatic point repeats the one the proposal created"
    assert_equal [ "reviewed", 0 ], [ earlier.reload.corrections_status, earlier.corrections_count ],
      "the proposal's rename is not taken for a correction of the user"
  end

  private
    def review_account(user, name)
      Account.create_and_sync({ name: name, balance: 100, currency: "USD", accountable_type: "Depository", owner: user, family: user.family },
        opening_balance_date: 10.days.ago.to_date)
    end

    def stage(user, name, **arguments)
      @review_key ||= ApiKey.create!(user: user, name: "Reviewer", scopes: %w[read_write], source: "web", display_key: "review_#{SecureRandom.hex(12)}")
      access = Api::Access.new(user: user, scopes: @review_key.scopes, credential: @review_key)
      Mcp::ChangeSet.find(Mcp::ChangeSet.stage!(access: access, name: name, arguments: arguments)[:change_set_id])
    end
end
