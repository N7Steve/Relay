require "test_helper"

class Transactions::BulkDeletionsControllerTest < ActionDispatch::IntegrationTest
  include StructuredLoanTestHelper
  setup do
    sign_in @user = users(:family_admin)
    @entry = entries(:transaction)
  end

  test "bulk delete" do
    transactions = @user.family.entries.transactions.excluding_transfer_transactions
    delete_count = transactions.size

    assert_difference([ "Transaction.count", "Entry.count" ], -delete_count) do
      post transactions_bulk_deletion_url, params: {
        bulk_delete: {
          entry_ids: transactions.pluck(:id)
        }
      }
    end

    assert_redirected_to transactions_url
    assert_equal "#{delete_count} transaction#{delete_count == 1 ? '' : 's'} deleted", flash[:notice]
  end

  test "bulk delete removes the complete transfer when one displayed leg is selected" do
    transfer = transfers(:one)
    entry_ids = [ transfer.outflow_transaction.entry.id, transfer.inflow_transaction.entry.id ]

    assert_difference "Transfer.count", -1 do
      assert_difference [ "Transaction.count", "Entry.count" ], -2 do
        post transactions_bulk_deletion_url, params: {
          bulk_delete: { entry_ids: [ entry_ids.first ] }
        }
      end
    end

    assert_not Transfer.exists?(transfer.id)
    assert_empty Entry.where(id: entry_ids)
    assert_equal "1 transaction deleted", flash[:notice]
  end

  test "bulk delete skips entries linked to scheduled payments" do
    family  = @user.family
    account = family.accounts.first
    sp = ScheduledPayment.create!(
      family: family, account: account,
      title: "Rent", amount: 500, currency: "USD",
      frequency: "monthly", frequency_day: 1,
      start_date: Date.current, next_run_date: Date.current,
      payment_type: "expense"
    )
    spe = sp.generate_pending_entry!
    spe.confirm!
    sp_entry_id = spe.reload.entry.id

    post transactions_bulk_deletion_url,
         params: { bulk_delete: { entry_ids: [ sp_entry_id ] } }

    assert Entry.exists?(sp_entry_id), "Scheduled payment entry should not be deleted in bulk"
  end

  test "bulk delete with rejected transfers" do
    entry = entries(:transaction)
    other_entry = entries(:transfer_out)

    # Create a rejected_transfer referencing the entry's transaction
    RejectedTransfer.create!(
      inflow_transaction: entry.entryable,
      outflow_transaction: other_entry.entryable
    )

    assert_difference "RejectedTransfer.count", -1 do
      assert_difference [ "Transaction.count", "Entry.count" ], -1 do
        post transactions_bulk_deletion_url, params: {
          bulk_delete: {
            entry_ids: [ entry.id ]
          }
        }
      end
    end

    assert_redirected_to transactions_url
    assert_equal "1 transaction deleted", flash[:notice]
  end

  # Protection is looked up for the requested entries and their transfers'
  # other legs only, not instance-wide; a transfer whose other leg is a
  # loan prepayment is still kept whole.
  test "bulk delete keeps a transfer whose other leg is a loan prepayment" do
    travel_to Date.new(2026, 11, 27) do
      ReferenceRate.delete_all
      loan = build_structured_mortgage(family: @user.family)
      source = @user.family.accounts.create!(name: "Ahorro", owner: @user, balance: 30_000, currency: "EUR", accountable: Depository.new)
      prepayment = Loan::PrepaymentRecorder.new(loan, source_account: source)
        .record(paid_on: Date.new(2026, 11, 20), amount: 5_000, mode: "reduce_term")
      transfer = prepayment.entry.transaction.transfer
      outflow_entry = transfer.outflow_transaction.entry

      assert_no_difference [ "Transfer.count", "Entry.count" ] do
        post transactions_bulk_deletion_url, params: { bulk_delete: { entry_ids: [ outflow_entry.id ] } }
      end

      assert Transfer.exists?(transfer.id)
      assert_equal "0 transactions deleted", flash[:notice]
    end
  end
end
