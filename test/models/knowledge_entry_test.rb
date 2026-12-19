require "test_helper"

class KnowledgeEntryTest < ActiveSupport::TestCase
  setup do
    @family = families(:dylan_family)
    @user = users(:family_admin)
  end

  test "recognizes entries whose concepts appear in bank texts, ignoring case" do
    remuneration = entry("Remuneración nómina", concepts: [ "LIQ. PROPIA CTA." ])
    entry("PayPal", concepts: [ "PAYPAL" ])

    assert_equal [ remuneration ], @family.knowledge_entries.recognizing([ "liq. propia cta. 12/2026", "Mercadona" ]).to_a
    assert_empty @family.knowledge_entries.recognizing([]).to_a
  end

  test "normalizes concepts and finds overlaps across scopes" do
    first = entry("Amazon refunds", concepts: [ " AMAZON ", "amazon", "" ])
    assert_equal [ "AMAZON" ], first.concepts

    second = entry("Amazon naming", concepts: [ "Amazon" ])
    account_scoped = entry("Amazon on card", concepts: [ "AMAZON" ], account: accounts(:credit_card))

    assert_equal [ second, account_scoped ].sort_by(&:id), first.overlapping.sort_by(&:id)
    assert_equal [ first, second ].sort_by(&:id), account_scoped.overlapping.sort_by(&:id)
    assert_empty entry("Unrelated", concepts: [ "SUNO" ]).overlapping
    other = entry("Someone else's Amazon", concepts: [ "AMAZON" ], user: users(:family_member))
    assert_not_includes first.overlapping, other, "another user's knowledge never overlaps"
    assert_empty other.overlapping
  end

  test "belongs to a user of its family" do
    record = @family.knowledge_entries.new(title: "Foreign", body: "Text", user: users(:empty), last_channel: "web")

    assert_not record.valid?
    assert record.errors.of_kind?(:user, :invalid)
  end

  test "stamps the validation date when validated and clears it otherwise" do
    record = entry("Suno fees", status: "hypothesis")
    assert_nil record.validated_at

    record.update!(status: "validated")
    assert record.validated_at

    record.update!(status: "hypothesis")
    assert_nil record.validated_at
  end

  test "matches free text in title, body and concepts" do
    record = entry("Bizum reembolsos", body: "Reducen el gasto compartido original", concepts: [ "BIZUM" ])

    assert_equal [ record ], @family.knowledge_entries.matching("compartido").to_a
    assert_equal [ record ], @family.knowledge_entries.matching("bizum").to_a
  end

  private
    def entry(title, body: "Explanation", concepts: [], status: "validated", account: nil, user: @user)
      @family.knowledge_entries.create!(title: title, body: body, concepts: concepts, status: status, account: account, user: user, last_channel: "web")
    end
end
