require "test_helper"

class TransfersControllerTest < ActionDispatch::IntegrationTest
  setup do
    sign_in users(:family_admin)
  end

  test "should get new" do
    get new_transfer_url
    assert_response :success

    assert_select "input[type='hidden'][name='transfer[from_account_id]']", count: 1
    assert_select "input[type='hidden'][name='transfer[to_account_id]']", count: 1
    assert_select "div.grid.grid-cols-2" do
      assert_select "input[name='transfer[amount]']", count: 1
      assert_select "input[name='transfer[date]']", count: 1
    end
    assert_select "input[name='transfer[name]']", count: 1
    assert_select "[data-controller='category-select']" do
      assert_select "input[type='hidden'][name='transfer[category_id]']", count: 1
      assert_select "[role='option'][data-category-id='#{categories(:subcategory).id}']" do
        assert_select "[data-testid='category-select-subcategory-indicator']", count: 1
      end
    end
  end

  test "household transfers expose native contribution and adjustment controls" do
    owner = users(:family_admin)
    member = users(:family_member)
    household = owner.family.accounts.create!(name: "Household account", balance: 0,
      currency: "USD", accountable: Depository.new, owner: owner)
    household.share_with!(member, permission: "full_control")
    household.replace_household_members!([ { user_id: owner.id }, { user_id: member.id } ])
    transfer = Transfer::Creator.new(family: owner.family, source_account_id: accounts(:depository).id,
      destination_account_id: household.id, amount: 25, date: Date.current).create

    get transfer_path(transfer)
    assert_response :success
    assert_select "input[name='household_contribution[enabled]'][type='checkbox'][checked]"
    assert_select "input[name='transfer[household_adjustment]'][type='checkbox']"
    assert_select "input[name='transfer[date]'][type='date'][value=?]", Date.current.iso8601
    assert_select "input[name='transfer[category_id]']", count: 0

    get account_path(household, tab: "activity")
    assert_response :success
    assert_select "[data-testid='transaction-member-avatar'][title=?]", owner.display_name

    previous_month = Date.current.beginning_of_month - 1.day
    patch transfer_path(transfer), params: { transfer: { date: previous_month.iso8601 } }
    assert_redirected_to transactions_url
    assert_equal 0, household.household_report(period: Period.calendar_month(Date.current)).contributions
    assert_equal 25, household.household_report(period: Period.calendar_month(previous_month)).contributions
  end

  test "changing the transfer date moves both currency legs and fees without converting them again" do
    owner = users(:family_admin)
    destination = owner.family.accounts.create!(name: "EUR account", balance: 0, currency: "EUR", accountable: Depository.new, owner: owner)
    old_date = Date.current.beginning_of_month
    new_date = old_date - 1.day
    transfer = Transfer::Creator.new(family: owner.family, source_account_id: accounts(:depository).id,
      destination_account_id: destination.id, amount: 25, exchange_rate: 0.8, date: old_date,
      source_fee_amount: 1, destination_fee_amount: 2).create
    movements = [ transfer.outflow_transaction, transfer.inflow_transaction, *transfer.fee_transactions ].map(&:entry)
    amounts = movements.to_h { |entry| [ entry.id, entry.amount ] }

    patch transfer_path(transfer), params: { transfer: { date: new_date.iso8601 } }

    assert_redirected_to transactions_url
    movements.each do |entry|
      assert_equal new_date, entry.reload.date
      assert_equal amounts.fetch(entry.id), entry.amount
      assert entry.locked?(:date)
    end
  end

  test "a transfer between two household accounts marks an adjustment only on the selected side" do
    owner = users(:family_admin)
    member = users(:family_member)
    source, destination = [ "First household", "Second household" ].map do |name|
      account = owner.family.accounts.create!(name: name, balance: 0, currency: "USD", accountable: Depository.new, owner: owner)
      account.share_with!(member, permission: "full_control")
      account.replace_household_members!([ { user_id: owner.id }, { user_id: member.id } ])
      account
    end
    transfer = Transfer::Creator.new(family: owner.family, source_account_id: source.id, destination_account_id: destination.id,
      amount: 25, date: Date.current).create

    get transfer_path(transfer)
    assert_response :success
    assert_select "input[name='transfer[outflow_household_adjustment]'][type='checkbox']"
    assert_select "input[name='transfer[inflow_household_adjustment]'][type='checkbox']"

    patch transfer_path(transfer), params: { transfer: { inflow_household_adjustment: "1" } }
    assert_redirected_to transactions_url
    assert transfer.inflow_transaction.reload.household_adjustment?
    assert_not transfer.outflow_transaction.reload.household_adjustment?
  end

  test "editing details preserves matched posting dates and invalid dates roll back other edits" do
    transfer = transfers(:one)
    outflow = transfer.outflow_transaction.entry
    inflow = transfer.inflow_transaction.entry
    outflow.update!(date: inflow.date - 1.day)

    patch transfer_path(transfer), params: { transfer: { notes: "Kept" } }
    assert_redirected_to transactions_url
    assert_equal inflow.date - 1.day, outflow.reload.date

    patch transfer_path(transfer), params: { transfer: { date: "2026-02-30", notes: "Discarded" } }
    assert_response :see_other
    assert_equal "Kept", transfer.reload.notes
    assert_equal inflow.date - 1.day, outflow.reload.date

    patch transfer_path(transfer), params: { transfer: { date: inflow.date.iso8601 } }
    assert_redirected_to transactions_url
    assert_equal inflow.date, outflow.reload.date
  end

  test "new with duplicate_transfer_id pre-fills the transfer form" do
    transfer = transfers(:one)
    transfer.outflow_transaction.update!(category: categories(:food_and_drink), tag_ids: [ tags(:one).id ])
    transfer.outflow_transaction.entry.update!(name: "Monthly savings")
    transfer.inflow_transaction.entry.update!(name: "Monthly savings")

    get new_transfer_url(duplicate_transfer_id: transfer.id)

    assert_response :success
    assert_select "input[name='transfer[from_account_id]'][value=?]", transfer.from_account.id
    assert_select "input[name='transfer[to_account_id]'][value=?]", transfer.to_account.id
    assert_select "input[name='transfer[date]'][value=?]", Date.current.iso8601
    assert_select "input[name='transfer[amount]'][value=?]", transfer.outflow_transaction.entry.amount.abs.to_s
    assert_select "input[name='transfer[name]'][value=?]", "Monthly savings"
    assert_select "input[name='transfer[category_id]'][value=?]", categories(:food_and_drink).id
    assert_select "[role='option'][data-tag-id='#{tags(:one).id}'][aria-selected='true']"
  end

  test "new with invalid duplicate_transfer_id renders an empty form" do
    get new_transfer_url(duplicate_transfer_id: SecureRandom.uuid)

    assert_response :success
    assert_select "input[name='transfer[amount]']" do |elements|
      assert_equal 0, elements.first["value"].to_d
    end
  end

  test "excludes disabled accounts from the new transfer form" do
    disabled_account = accounts(:depository)
    disabled_account.update!(status: "disabled")

    get new_transfer_url

    assert_response :success
    assert_no_match disabled_account.name, response.body
  end

  test "can create transfers" do
    assert_difference "Transfer.count", 1 do
      post transfers_url, params: {
        transfer: {
          from_account_id: accounts(:depository).id,
          to_account_id: accounts(:credit_card).id,
          date: Date.current,
          amount: 100,
          name: "Monthly savings"
        }
      }
      assert_enqueued_with job: SyncJob
    end

    transfer = Transfer.order(:created_at).last
    assert_equal "Monthly savings", transfer.outflow_transaction.entry.name
    assert_equal "Monthly savings", transfer.inflow_transaction.entry.name
  end

  test "resubmitting the same idempotency key does not create a duplicate transfer" do
    idempotency_key = SecureRandom.uuid
    params = {
      transfer: {
        from_account_id: accounts(:depository).id,
        to_account_id: accounts(:credit_card).id,
        date: Date.current,
        amount: 100,
        name: "Test Transfer",
        idempotency_key: idempotency_key
      }
    }

    assert_difference "Transfer.count", 1 do
      assert_difference "Entry.count", 2 do
        post transfers_url, params: params
      end
    end
    first_transfer = Transfer.order(:created_at).last

    # Simulates a double-click or a browser retry: same form, same
    # idempotency key, submitted again after the first request already
    # completed and committed.
    assert_no_difference [ "Transfer.count", "Entry.count" ] do
      post transfers_url, params: params
    end
    assert_redirected_to transactions_path
  end

  test "the idempotency key does not mark either leg as provider-linked" do
    # Regression test: the key must not be stored in external_id/source
    # (Entry#linked? = external_id.present?), or an ordinary manual transfer
    # would incorrectly look provider-synced.
    post transfers_url, params: {
      transfer: {
        from_account_id: accounts(:depository).id,
        to_account_id: accounts(:credit_card).id,
        date: Date.current,
        amount: 100,
        name: "Test Transfer",
        source_fee_amount: 3,
        idempotency_key: SecureRandom.uuid
      }
    }

    transfer = Transfer.order(:created_at).last
    [ transfer.outflow_transaction.entry, transfer.inflow_transaction.entry, transfer.fee_transactions.first.entry ].each do |entry|
      assert_not entry.linked?
      assert_nil entry.external_id
      assert_nil entry.source
    end
  end

  test "each leg gets a distinct idempotency key so fee legs don't collide with their primary leg" do
    # Regression test: the outflow/source-fee share source_account, and the
    # inflow/destination-fee share destination_account. The unique index is
    # scoped per account_id, so without role-specific suffixes a fee leg
    # would collide with its primary leg under the same idempotency key.
    post transfers_url, params: {
      transfer: {
        from_account_id: accounts(:depository).id,
        to_account_id: accounts(:credit_card).id,
        date: Date.current,
        amount: 100,
        name: "Test Transfer",
        source_fee_amount: 2,
        destination_fee_amount: 3,
        idempotency_key: SecureRandom.uuid
      }
    }

    transfer = Transfer.order(:created_at).last
    keys = [
      transfer.outflow_transaction.entry.idempotency_key,
      transfer.inflow_transaction.entry.idempotency_key,
      transfer.fee_transactions.map { |t| t.entry.idempotency_key }
    ].flatten

    assert_equal keys.uniq.length, keys.length
    assert keys.all?(&:present?)
  end

  test "handles a genuine concurrent double-submit without raising or duplicating" do
    idempotency_key = SecureRandom.uuid
    from_account = accounts(:depository)
    to_account = accounts(:credit_card)

    # Simulates the race: another request with the same idempotency key wins
    # and commits its transfer in the window between our pre-check (which
    # therefore still sees nothing, hence the first `nil`) and our own
    # Transfer#save! (which then hits the real partial unique index on
    # entries(account_id, idempotency_key) and raises RecordNotUnique,
    # exactly like the DB would under real concurrent requests). The rescue
    # then re-runs the same lookup, this time finding the winner.
    winning_transfer = Transfer::Creator.new(
      family: users(:family_admin).family,
      source_account_id: from_account.id,
      destination_account_id: to_account.id,
      date: Date.current,
      amount: 100,
      idempotency_key: idempotency_key
    ).create
    Transfer::Creator.any_instance.stubs(:find_existing_transfer).returns(nil, winning_transfer)
    Transfer.any_instance.stubs(:save!).raises(ActiveRecord::RecordNotUnique.new("duplicate key value violates unique constraint"))

    assert_no_difference [ "Transfer.count", "Entry.count" ] do
      post transfers_url, params: {
        transfer: {
          from_account_id: from_account.id,
          to_account_id: to_account.id,
          date: Date.current,
          amount: 100,
          name: "Test Transfer",
          idempotency_key: idempotency_key
        }
      }
    end

    assert_redirected_to transactions_path
  end

  test "a RecordNotUnique with no matching transfer is not silently swallowed" do
    idempotency_key = SecureRandom.uuid

    # Defensive-branch coverage: if the unique index ever rejects an insert
    # for a reason other than "another request with this exact idempotency
    # key already won," we must not pretend it succeeded - it should
    # surface as a stale-form error instead of a raw DB exception.
    Transfer::Creator.any_instance.stubs(:find_existing_transfer).returns(nil)
    Transfer.any_instance.stubs(:save!).raises(ActiveRecord::RecordNotUnique.new("duplicate key value violates unique constraint"))

    assert_no_difference [ "Transfer.count", "Entry.count" ] do
      post transfers_url, params: {
        transfer: {
          from_account_id: accounts(:depository).id,
          to_account_id: accounts(:credit_card).id,
          date: Date.current,
          amount: 100,
          name: "Test Transfer",
          idempotency_key: idempotency_key
        }
      }
    end

    assert_response :unprocessable_entity
  end

  test "reusing a key for a genuinely different request does not silently return the old transfer" do
    idempotency_key = SecureRandom.uuid
    from_account = accounts(:depository)
    to_account = accounts(:credit_card)
    other_destination = accounts(:other_liability)

    assert_difference "Transfer.count", 1 do
      post transfers_url, params: {
        transfer: {
          from_account_id: from_account.id,
          to_account_id: to_account.id,
          date: Date.current,
          amount: 100,
          name: "Test Transfer",
          idempotency_key: idempotency_key
        }
      }
    end

    # Simulates a stale hidden field (cached page / reopened dialog) still
    # carrying the first request's key while the user changed the
    # destination account before resubmitting.
    assert_no_difference [ "Transfer.count", "Entry.count" ] do
      post transfers_url, params: {
        transfer: {
          from_account_id: from_account.id,
          to_account_id: other_destination.id,
          date: Date.current,
          amount: 100,
          name: "Test Transfer",
          idempotency_key: idempotency_key
        }
      }
    end

    assert_response :unprocessable_entity
  end

  test "reusing a key with a different fee does not silently return the old transfer" do
    idempotency_key = SecureRandom.uuid
    from_account = accounts(:depository)
    to_account = accounts(:credit_card)

    assert_difference "Transfer.count", 1 do
      post transfers_url, params: {
        transfer: {
          from_account_id: from_account.id,
          to_account_id: to_account.id,
          date: Date.current,
          amount: 100,
          name: "Test Transfer",
          idempotency_key: idempotency_key
        }
      }
    end

    # Same accounts/date/amount/key as the first request, but a fee was
    # added before resubmitting - the persisted effect differs, so this
    # must not be reported as a successful retry of the fee-less transfer.
    assert_no_difference [ "Transfer.count", "Entry.count" ] do
      post transfers_url, params: {
        transfer: {
          from_account_id: from_account.id,
          to_account_id: to_account.id,
          date: Date.current,
          amount: 100,
          name: "Test Transfer",
          source_fee_amount: 5,
          idempotency_key: idempotency_key
        }
      }
    end

    assert_response :unprocessable_entity
  end

  test "reusing a key with a different exchange rate does not silently return the old transfer" do
    idempotency_key = SecureRandom.uuid
    usd_account = accounts(:depository)
    eur_account = users(:family_admin).family.accounts.create!(
      name: "EUR Account",
      balance: 1000,
      currency: "EUR",
      accountable: Depository.new
    )

    assert_difference "Transfer.count", 1 do
      post transfers_url, params: {
        transfer: {
          from_account_id: usd_account.id,
          to_account_id: eur_account.id,
          date: Date.current,
          amount: 100,
          exchange_rate: 0.9,
          idempotency_key: idempotency_key
        }
      }
    end

    # Same accounts/date/amount/key, but a different exchange rate - the
    # persisted inflow amount would differ, so this must not be reported as
    # a successful retry of the first, differently-converted transfer.
    assert_no_difference [ "Transfer.count", "Entry.count" ] do
      post transfers_url, params: {
        transfer: {
          from_account_id: usd_account.id,
          to_account_id: eur_account.id,
          date: Date.current,
          amount: 100,
          exchange_rate: 0.5,
          idempotency_key: idempotency_key
        }
      }
    end

    assert_response :unprocessable_entity
  end

  test "can create transfer with custom exchange rate" do
    usd_account = accounts(:depository)
    eur_account = users(:family_admin).family.accounts.create!(
      name: "EUR Account",
      balance: 1000,
      currency: "EUR",
      accountable: Depository.new
    )

    assert_equal "USD", usd_account.currency
    assert_equal "EUR", eur_account.currency

    assert_difference "Transfer.count", 1 do
      post transfers_url, params: {
        transfer: {
          from_account_id: usd_account.id,
          to_account_id: eur_account.id,
          date: Date.current,
          amount: 100,
          exchange_rate: 0.92
        }
      }
    end

    transfer = Transfer.where(
      "outflow_transaction_id IN (?) AND inflow_transaction_id IN (?)",
      usd_account.transactions.pluck(:id),
      eur_account.transactions.pluck(:id)
    ).last
    assert_not_nil transfer
    assert_equal "USD", transfer.outflow_transaction.entry.currency
    assert_equal "EUR", transfer.inflow_transaction.entry.currency
    assert_equal 100, transfer.outflow_transaction.entry.amount
    assert_in_delta(-92, transfer.inflow_transaction.entry.amount, 0.01)
  end

  test "exchange_rate endpoint returns 400 when from currency is missing" do
    get exchange_rate_url, params: {
      to: "USD"
    }

    assert_response :bad_request
    json_response = JSON.parse(response.body)
    assert_equal "from and to currencies are required", json_response["error"]
  end

  test "exchange_rate endpoint returns 400 when to currency is missing" do
    get exchange_rate_url, params: {
      from: "EUR"
    }

    assert_response :bad_request
    json_response = JSON.parse(response.body)
    assert_equal "from and to currencies are required", json_response["error"]
  end

  test "exchange_rate endpoint returns 400 on invalid date format" do
    get exchange_rate_url, params: {
      from: "EUR",
      to: "USD",
      date: "not-a-date"
    }

    assert_response :bad_request
    json_response = JSON.parse(response.body)
    assert_equal "Invalid date format", json_response["error"]
  end

  test "exchange_rate endpoint returns rate for different currencies" do
    ExchangeRate.expects(:find_rate)
                .with(from: "USD", to: "EUR", date: Date.current)
                .returns(OpenStruct.new(rate: 0.92))

    get exchange_rate_url, params: {
      from: "USD",
      to: "EUR",
      date: Date.current.to_s
    }

    assert_response :success
    json_response = JSON.parse(response.body)
    assert_equal 0.92, json_response["rate"]
  end

  test "exchange_rate endpoint returns error when exchange rate unavailable" do
    ExchangeRate.expects(:find_rate)
                .with(from: "USD", to: "EUR", date: Date.current)
                .returns(nil)

    get exchange_rate_url, params: {
      from: "USD",
      to: "EUR",
      date: Date.current.to_s
    }

    assert_response :not_found
    json_response = JSON.parse(response.body)
    assert_equal "Exchange rate not found", json_response["error"]
  end

  test "cannot create transfer when exchange rate unavailable and no custom rate provided" do
    usd_account = accounts(:depository)
    eur_account = users(:family_admin).family.accounts.create!(
      name: "EUR Account",
      balance: 1000,
      currency: "EUR",
      accountable: Depository.new
    )

    ExchangeRate.stubs(:find_rate).returns(nil)

    assert_no_difference "Transfer.count" do
      post transfers_url, params: {
        transfer: {
          from_account_id: usd_account.id,
          to_account_id: eur_account.id,
          date: Date.current,
          amount: 100
        }
      }
    end

    assert_response :unprocessable_entity
  end

  test "can create transfer with source fee" do
    assert_difference "Transfer.count", 1 do
      post transfers_url, params: {
        transfer: {
          from_account_id: accounts(:depository).id,
          to_account_id: accounts(:credit_card).id,
          date: Date.current,
          amount: 100,
          source_fee_amount: 3
        }
      }
    end

    transfer = Transfer.order(created_at: :desc).first
    assert_equal 100, transfer.amount
    assert_equal 3, transfer.derived_source_fee_amount
    assert_equal 0, transfer.derived_destination_fee_amount
    # Outflow should be principal only (no fee baked in)
    assert_equal 100, transfer.outflow_transaction.entry.amount
    # Inflow should be -(converted_principal)
    assert_equal(-100, transfer.inflow_transaction.entry.amount)
    # Fee transaction should be created
    assert_equal 1, transfer.fee_transactions.count
    fee_tx = transfer.fee_transactions.first
    assert_equal "standard", fee_tx.kind
    assert_equal 3, fee_tx.entry.amount
    assert_equal accounts(:depository).id, fee_tx.entry.account_id
    assert transfer.has_source_fee?
    assert_not transfer.has_destination_fee?
  end

  test "can create transfer with destination fee" do
    assert_difference "Transfer.count", 1 do
      post transfers_url, params: {
        transfer: {
          from_account_id: accounts(:depository).id,
          to_account_id: accounts(:credit_card).id,
          date: Date.current,
          amount: 100,
          destination_fee_amount: 3
        }
      }
    end

    transfer = Transfer.order(created_at: :desc).first
    assert_equal 100, transfer.amount
    assert_equal 0, transfer.derived_source_fee_amount
    assert_equal 3, transfer.derived_destination_fee_amount
    # Outflow should be principal only
    assert_equal 100, transfer.outflow_transaction.entry.amount
    # Inflow should be -(converted_principal)
    assert_equal(-100, transfer.inflow_transaction.entry.amount)
    # Fee transaction should be created
    assert_equal 1, transfer.fee_transactions.count
    fee_tx = transfer.fee_transactions.first
    assert_equal "standard", fee_tx.kind
    assert_equal 3, fee_tx.entry.amount
    assert_equal accounts(:credit_card).id, fee_tx.entry.account_id
    assert_not transfer.has_source_fee?
    assert transfer.has_destination_fee?
  end

  test "can create transfer with both source and destination fees" do
    assert_difference "Transfer.count", 1 do
      post transfers_url, params: {
        transfer: {
          from_account_id: accounts(:depository).id,
          to_account_id: accounts(:credit_card).id,
          date: Date.current,
          amount: 100,
          source_fee_amount: 2,
          destination_fee_amount: 3
        }
      }
    end

    transfer = Transfer.order(created_at: :desc).first
    assert_equal 100, transfer.amount
    assert_equal 2, transfer.derived_source_fee_amount
    assert_equal 3, transfer.derived_destination_fee_amount
    # Outflow should be principal only
    assert_equal 100, transfer.outflow_transaction.entry.amount
    # Inflow should be -(converted_principal)
    assert_equal(-100, transfer.inflow_transaction.entry.amount)
    # Two fee transactions should be created
    assert_equal 2, transfer.fee_transactions.count
    source_fee_tx = transfer.fee_transactions.find { |t| t.entry.account_id == accounts(:depository).id }
    dest_fee_tx = transfer.fee_transactions.find { |t| t.entry.account_id == accounts(:credit_card).id }
    assert_equal 2, source_fee_tx.entry.amount
    assert_equal 3, dest_fee_tx.entry.amount
    assert transfer.has_fees?
  end

  test "derived fee methods reflect fee transaction entry edits" do
    post transfers_url, params: {
      transfer: {
        from_account_id: accounts(:depository).id,
        to_account_id: accounts(:credit_card).id,
        date: Date.current,
        amount: 100,
        source_fee_amount: 3
      }
    }

    transfer = Transfer.order(created_at: :desc).first
    assert_equal 3, transfer.derived_source_fee_amount

    # Simulate an independent edit of the fee transaction entry
    fee_tx = transfer.fee_transactions.first
    fee_tx.entry.update!(amount: 5)

    # Derived fee should reflect the updated entry
    transfer.reload
    assert_equal 5, transfer.derived_source_fee_amount
    assert transfer.has_source_fee?
  end

  test "exchange_rate endpoint returns same_currency for matching currencies" do
    get exchange_rate_url, params: {
      from: "USD",
      to: "USD"
    }

    assert_response :success
    json_response = JSON.parse(response.body)
    assert_equal true, json_response["same_currency"]
    assert_equal 1.0, json_response["rate"]
  end

  test "soft deletes transfer" do
    assert_difference -> { Transfer.count }, -1 do
      delete transfer_url(transfers(:one))
    end
  end

  test "can create transfer with tags on both sides" do
    tag = tags(:one)

    assert_difference "Transfer.count", 1 do
      post transfers_url, params: {
        transfer: {
          from_account_id: accounts(:depository).id,
          to_account_id: accounts(:credit_card).id,
          date: Date.current,
          amount: 100,
          tag_ids: [ tag.id ]
        }
      }
    end

    transfer = Transfer.order(:created_at).last
    assert_equal [ tag.id ], transfer.outflow_transaction.tag_ids
    assert_equal [ tag.id ], transfer.inflow_transaction.tag_ids
  end

  test "updating transfer tags keeps and hides another members tags" do
    transfer = transfers(:one)
    member = users(:family_member)
    theirs = member.tags.create!(family: member.family, name: "Member private transfer tag")
    legs = [ transfer.outflow_transaction, transfer.inflow_transaction ]
    legs.each { |transaction| transaction.tags = [ theirs ] }

    get transfer_url(transfer)
    assert_response :success
    assert_not_includes response.body, theirs.name

    patch tags_transfer_url(transfer), params: { tag_ids: [ tags(:one).id ] }, as: :json

    assert_response :success
    assert_equal [ tags(:one).id ], JSON.parse(response.body)["tag_ids"]
    legs.each { |transaction| assert_equal [ tags(:one).id, theirs.id ].sort, transaction.reload.tag_ids.sort }
  end

  test "can update transfer tags on both sides" do
    transfer = transfers(:one)
    tag = tags(:one)

    patch tags_transfer_url(transfer), params: { tag_ids: [ tag.id ] }, as: :json

    assert_response :success
    assert_equal [ tag.id ], transfer.outflow_transaction.reload.tag_ids
    assert_equal [ tag.id ], transfer.inflow_transaction.reload.tag_ids
    assert_equal [ tag.id ], JSON.parse(response.body)["tag_ids"]
  end

  test "update transfer tags ignores tags from other families" do
    transfer = transfers(:one)
    family_tag = tags(:one)
    other_family = Family.create!(name: "Other Family", currency: "USD")
    other_tag = other_family.tags.create!(name: "Foreign")

    patch tags_transfer_url(transfer), params: {
      tag_ids: [ family_tag.id, other_tag.id ]
    }, as: :json

    assert_response :success
    assert_equal [ family_tag.id ], transfer.outflow_transaction.reload.tag_ids
    assert_equal [ family_tag.id ], transfer.inflow_transaction.reload.tag_ids
  end

  test "can clear transfer tags" do
    transfer = transfers(:one)
    tag = tags(:one)
    transfer.outflow_transaction.update!(tag_ids: [ tag.id ])
    transfer.inflow_transaction.update!(tag_ids: [ tag.id ])

    patch tags_transfer_url(transfer), params: { tag_ids: [] }, as: :json

    assert_response :success
    assert_empty transfer.outflow_transaction.reload.tag_ids
    assert_empty transfer.inflow_transaction.reload.tag_ids
  end

  test "update tags requires annotate permission on both transfer sides" do
    # family_member: full_control on depository (outflow), read_only on credit_card (inflow)
    sign_in users(:family_member)
    transfer = transfers(:one)
    tag = tags(:one)
    original_outflow_tags = transfer.outflow_transaction.tag_ids
    original_inflow_tags = transfer.inflow_transaction.tag_ids

    patch tags_transfer_url(transfer), params: { tag_ids: [ tag.id ] }, as: :json

    assert_response :forbidden
    assert_equal I18n.t("accounts.not_authorized"), JSON.parse(response.body)["error"]
    assert_equal original_outflow_tags, transfer.outflow_transaction.reload.tag_ids
    assert_equal original_inflow_tags, transfer.inflow_transaction.reload.tag_ids
  end

  test "can add notes to transfer" do
    transfer = transfers(:one)
    assert_nil transfer.notes

    patch transfer_url(transfer), params: { transfer: { notes: "Test notes" } }

    assert_redirected_to transactions_url
    assert_equal "Transfer updated", flash[:notice]
    assert_equal "Test notes", transfer.reload.notes
  end

  test "a writer on one side can reject a pending match without access to the other account" do
    member = users(:family_member)
    source = accounts(:depository)
    destination = accounts(:credit_card)
    destination.account_shares.where(user: member).destroy_all
    outflow = source.entries.create!(name: "Pending shared account charge", date: Date.current, amount: 345,
      currency: source.currency, entryable: Transaction.new)
    inflow = destination.entries.create!(name: "Private account charge", date: Date.current, amount: -345,
      currency: destination.currency, entryable: Transaction.new)
    transfer = Transfer.create!(outflow_transaction: outflow.transaction, inflow_transaction: inflow.transaction, status: "pending")
    transfer.reclassify_transactions!
    sign_in member

    get account_path(source, tab: "activity")
    assert_response :success
    assert_select "form[action=?]", reject_match_transfer_path(transfer)
    assert_select "button[title=?]", I18n.t("transactions.transfer_match.confirm_match"), count: 0
    assert_not_includes response.body, inflow.name

    get transfer_url(transfer)
    assert_response :not_found

    patch transfer_url(transfer), params: { transfer: { status: "confirmed" } }
    assert_response :not_found
    assert_predicate transfer.reload, :pending?

    assert_no_difference "Entry.count" do
      assert_difference "RejectedTransfer.count", 1 do
        patch reject_match_transfer_url(transfer)
      end
    end
    assert_redirected_to transactions_url
    refute Transfer.exists?(transfer.id)
    assert_equal [ 345, -345 ], [ outflow.reload.amount, inflow.reload.amount ]
    assert_equal %w[standard standard], [ outflow.transaction.kind, inflow.transaction.kind ]
  end

  test "the pending-match rejection cannot remove a confirmed transfer" do
    transfer = transfers(:one)
    transfer.confirm!

    assert_no_difference "Transfer.count" do
      patch reject_match_transfer_url(transfer)
    end
    assert_response :not_found
    assert_predicate transfer.reload, :confirmed?
  end

  test "handles rejection without FrozenError" do
    transfer = transfers(:one)

    assert_difference "Transfer.count", -1 do
      patch transfer_url(transfer), params: {
        transfer: {
          status: "rejected"
        }
      }
    end

    assert_redirected_to transactions_url
    assert_equal "Transfer updated", flash[:notice]

    # Verify the transfer was actually destroyed
    assert_raises(ActiveRecord::RecordNotFound) do
      transfer.reload
    end
  end
end
