require "test_helper"

class BankEvidence::IngestionTest < ActiveSupport::TestCase
  setup do
    @user = users(:family_admin)
    @family = @user.family
    @account = @family.accounts.create!(name: "Evidence checking", owner: @user, balance: 1000, currency: "EUR", accountable: Depository.new)
    @source = @family.bank_evidence_sources.create!(name: "Checking", currency: "EUR", account: @account, owner: @user)
  end

  test "records each line once, counting repeats within a submission as distinct movements" do
    coffee = line("2026-11-02", "2.40", "debit", description: "CAFE CENTRAL")
    batch = ingest([ coffee, coffee, line("2026-11-02", "1200", "credit", description: "NOMINA") ], origin: "november.csv")

    assert_equal [ 3, 3, 0, 0 ], batch.slice(:received_count, :inserted_count, :duplicate_count, :differing_count).values
    assert_equal 3, @source.records.count
    assert_equal Date.new(2026, 11, 2), batch.first_booked_on
    assert_equal "web", batch.channel
    assert_equal "november.csv", batch.origin
    assert_equal @user, batch.submitted_by
    assert_not_nil @source.reload.last_ingested_at
  end

  test "overlapping submissions are deterministic: kept lines are duplicates and never overwritten" do
    coffee = line("2026-11-02", "2.40", "debit", description: "Cafe  Central ")
    ingest([ coffee, coffee ])
    original = @source.records.order(:created_at).pluck(:id, :content_digest)

    enriched = coffee.merge("value_date" => "2026-11-03", "description" => "CAFE CENTRAL")
    batch = ingest([ enriched, enriched, coffee ])

    assert_equal [ 3, 1, 2, 1 ], batch.slice(:received_count, :inserted_count, :duplicate_count, :differing_count).values
    assert_equal 3, @source.records.count, "a third identical coffee in a later export is a new movement"
    assert_equal original, @source.records.where(id: original.map(&:first)).order(:created_at).pluck(:id, :content_digest)
  end

  test "matches unchanged occurrences before counting corrections within a partial or reordered overlap" do
    first = line("2026-11-02", "2.40", "debit", description: "Cafe", value_date: "2026-11-02")
    second = first.merge("value_date" => "2026-11-03")
    ingest([ first, second ])
    original = @source.records.order(:id).pluck(:id, :content_digest)

    assert_equal 0, ingest([ second ]).differing_count
    assert_equal 0, ingest([ second, first ]).differing_count
    batch = ingest([ second, first.merge("balance_after" => "11") ])
    assert_equal [ 0, 2, 1 ], batch.slice(:inserted_count, :duplicate_count, :differing_count).values
    assert_equal original, @source.records.order(:id).pluck(:id, :content_digest)
  end

  test "keeps changes to identity fields as separate evidence even when the bank reference repeats" do
    original = line("2026-11-02", "2.40", "debit", description: "Cafe", bank_reference: "R-1")
    ingest([ original ])
    amended = original.merge("description" => "Cafe (corrected)")

    assert_equal 1, ingest([ amended ]).inserted_count
    assert_equal 0, ingest([ amended ]).inserted_count
    assert_equal [ "Cafe", "Cafe (corrected)" ], @source.records.order(:description).pluck(:description)
  end

  test "canonicalizes signed zero before deduplication and integrity verification" do
    original = line("2026-11-02", "-0.00", "debit", balance_after: "-0.00")
    record = ingest([ original ]).records.sole

    assert record.intact?
    batch = ingest([ original.merge("amount" => "0", "balance_after" => "0.0") ])
    assert_equal [ 0, 1, 0 ], batch.slice(:inserted_count, :duplicate_count, :differing_count).values
  end

  test "a single invalid line refuses the whole submission" do
    error = assert_raises(BankEvidence::Invalid) do
      ingest([ line("2026-11-02", "2.40", "debit"), line("2026-13-01", "-5", "out").merge("unexpected" => true) ])
    end

    assert_match "items[1].booked_on must be a YYYY-MM-DD date", error.message
    assert_includes error.errors, "items[1].amount must not be negative (use direction)"
    assert_includes error.errors, "items[1].direction must be credit or debit"
    assert_includes error.errors, "items[1] has unknown fields: unexpected"
    assert_equal 0, @source.records.count
    assert_equal 0, @source.batches.count
  end

  test "rejects floats, excess precision and lines outside the declared period" do
    error = assert_raises(BankEvidence::Invalid) { ingest([ line("2026-11-02", 2.4, "debit"), line("2026-11-02", "2.40001", "debit") ]) }
    assert_includes error.errors, "items[0].amount must be a decimal string such as \"45.10\""
    assert_includes error.errors, "items[1].amount has more than 4 decimals"

    error = assert_raises(BankEvidence::Invalid) do
      ingest([ line("2026-10-31", "1", "debit") ], period_start: Date.new(2026, 11, 1), period_end: Date.new(2026, 11, 30))
    end
    assert_includes error.errors, "items 0 are booked outside the declared period"
  end

  test "keeps provenance, the reported balance and verifiable content" do
    batch = ingest([ line("2026-11-05", "45.10", "debit", counterparty_name: "Mercadona", balance_after: "-12.5",
      original_amount: "49", original_currency: "USD", exchange_rate: "0.9204081633", raw: { "b" => 1, "a" => { "z" => true, "c" => [ 1 ] } }) ],
      period_start: Date.new(2026, 11, 1), period_end: Date.new(2026, 11, 30), balance_amount: BigDecimal("-12.5"), balance_date: Date.new(2026, 11, 30))
    record = batch.records.sole

    assert_equal BigDecimal("-12.5"), batch.balance_amount
    assert_equal BigDecimal("45.1"), record.ledger_amount
    assert_equal '{"a":{"c":[1],"z":true},"b":1}', record.raw_payload
    assert record.intact?
    record.update_column(:description, "Edited outside Relay")
    assert_not record.reload.intact?
  end

  test "evidence is immutable and survives deleting its account without touching the ledger" do
    entries = @account.entries.count
    ingest([ line("2026-11-02", "2.40", "debit") ])
    record = @source.records.sole

    assert_raises(ActiveRecord::ReadOnlyRecord) { record.update!(description: "changed") }
    assert_raises(ActiveRecord::ReadOnlyRecord) { record.destroy }
    assert_raises(ActiveRecord::ReadOnlyRecord) { @source.batches.sole.destroy }
    assert_equal entries, @account.entries.count
    assert_equal BigDecimal("1000"), @account.reload.balance

    @account.destroy!
    assert_nil @source.reload.account_id
    assert_equal 1, @source.records.count
  end

  test "archived sources accept no evidence and one account has at most one source" do
    @source.update!(archived: true)
    assert_raises(BankEvidence::Invalid) { ingest([ line("2026-11-02", "1", "debit") ]) }

    duplicate = @family.bank_evidence_sources.new(name: "Second", currency: "EUR", account: @account)
    assert_not duplicate.valid?
    assert duplicate.errors.of_kind?(:account_id, :taken)
  end

  test "deleting a source removes all its evidence" do
    ingest([ line("2026-11-02", "1", "debit") ])
    assert_difference [ "BankEvidence::Record.count", "BankEvidence::Batch.count" ], -1 do
      @source.destroy!
    end
  end

  test "pending lines come only from the bank sync, never absorb booked twins and leave booked keys unchanged" do
    coffee = line("2026-11-02", "2.40", "debit", description: "CAFE")
    booked_key = ingest([ coffee ]).records.first.identity_key

    error = assert_raises(BankEvidence::Invalid) { ingest([ coffee.merge("pending" => true) ]) }
    assert_includes error.errors.join, "pending movements are accepted only from the bank synchronization"

    batch = @source.ingest!([ coffee.merge("pending" => true), coffee ], submitted_by: nil, channel: "system")
    assert_equal [ 2, 1, 1 ], batch.slice(:received_count, :inserted_count, :duplicate_count).values
    pending = @source.records.pending.sole
    assert pending.intact?
    assert_equal booked_key, @source.records.booked.sole.identity_key

    assert_equal 0, @source.discard_stale_pending!([ pending.content_digest ])
    assert_equal 1, @source.discard_stale_pending!([])
    assert_equal 1, @source.records.count
  end

  private
    def line(date, amount, direction, **fields)
      { "booked_on" => date, "amount" => amount, "direction" => direction }.merge(fields.stringify_keys)
    end

    def ingest(items, **provenance)
      @source.ingest!(items, submitted_by: @user, channel: "web", **provenance)
    end
end
