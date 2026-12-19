require "test_helper"

class Account::ReviewPointTest < ActiveSupport::TestCase
  setup do
    @user = users(:family_admin)
    @family = @user.family
    @account = Account.create_and_sync({ name: "Reviewed checking", balance: 500, currency: "USD", accountable_type: "Depository",
      owner: @user, family: @family }, opening_balance_date: 40.days.ago.to_date)
    @category = @family.categories.create!(name: "Subscriptions review", color: "#123456")
    @tag = @family.tags.create!(name: "Reviewed tag", color: "#654321", user: @user)
    @kept = movement("LIQ. PROPIA CTA.", "-1.25", 4.days.ago.to_date)
    @deleted = movement("Card fee", "0.90", 3.days.ago.to_date)
  end

  test "shows what the user corrected since the review point" do
    point = Account::ReviewPoint.capture!(account: @account, created_by: @user, channel: "mcp")
    assert_equal Date.current - 90, point.window_start

    @kept.update!(name: "Remuneración cuenta nómina", entryable_attributes: { id: @kept.entryable_id, category_id: @category.id, tag_ids: [ @tag.id ] })
    @deleted.destroy!
    added = movement("Bizum reembolso", "-12", Date.current)

    changes = point.changes(viewer: @user)

    modified = changes[:modified].sole
    assert_equal @kept.id, modified[:entry_id]
    by_field = modified[:changes].index_by { |row| row[:field] }
    assert_equal [ "LIQ. PROPIA CTA.", "Remuneración cuenta nómina" ], by_field["name"].values_at(:before, :after)
    assert_equal({ id: @category.id, name: "Subscriptions review" }, by_field["category_id"][:after])
    assert_equal [ { id: @tag.id, name: "Reviewed tag" } ], by_field["tag_ids"][:after]
    assert_equal [ "Card fee" ], changes[:deleted].map { |row| row[:name] }
    assert_equal [ added.id ], changes[:added].map { |row| row[:entry_id] }
  end

  test "starts after the latest consolidation and hides other users' tags" do
    Account::Consolidation.declare!(account: @account, as_of: 5.days.ago.to_date, balance: 500, created_by: @user, channel: "web")
    member = users(:family_member)
    private_tag = @family.tags.create!(name: "Private", color: "#111111", user: member)
    point = Account::ReviewPoint.capture!(account: @account, created_by: @user, channel: "web")
    assert_equal 4.days.ago.to_date, point.window_start

    @kept.transaction.taggings.create!(tag: private_tag)

    assert_empty point.changes(viewer: @user)[:modified], "another user's personal tag is not a correction the viewer can see"
  end

  private
    def movement(name, amount, date)
      @account.entries.create!(name: name, date: date, amount: amount.to_d, currency: "USD", entryable: Transaction.new)
    end
end
