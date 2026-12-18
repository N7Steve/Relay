require "test_helper"

class BankEvidence::EnableBankingFormatTest < ActiveSupport::TestCase
  test "translates a booked PSD2 transaction into the canonical contract and keeps the original" do
    raw = {
      "transaction_id" => "TX-1", "entry_reference" => "ER-1", "status" => "BOOK", "credit_debit_indicator" => "DBIT",
      "booking_date" => "2026-11-05", "value_date" => "2026-11-06",
      "transaction_amount" => { "amount" => "45.10", "currency" => "EUR" },
      "creditor" => { "name" => "MERCADONA" }, "creditor_account" => { "iban" => "ES0000000000000000000001" },
      "remittance_information" => [ "Apple pay: MERCADONA 1234", "MADRID" ],
      "bank_transaction_code" => { "code" => "PMNT", "sub_code" => "CCRD", "description" => "Card payment" },
      "merchant_category_code" => "5411",
      "balance_after_transaction" => { "balance_amount" => { "amount" => "-12.50", "currency" => "EUR" } },
      "exchange_rate" => { "exchange_rate" => "0.920408163265306", "instructed_amount" => { "amount" => "49.00", "currency" => "USD" } }
    }

    item = BankEvidence::EnableBankingFormat.item(raw)

    assert_equal({ "booked_on" => "2026-11-05", "value_date" => "2026-11-06", "amount" => "45.10", "direction" => "debit", "currency" => "EUR",
      "description" => "Apple pay: MERCADONA 1234", "counterparty_name" => "MERCADONA", "counterparty_account" => "ES0000000000000000000001",
      "remittance_information" => "Apple pay: MERCADONA 1234\nMADRID", "bank_reference" => "TX-1", "bank_transaction_code" => "PMNT/CCRD",
      "merchant_category_code" => "5411", "balance_after" => "-12.50", "original_amount" => "49.00", "original_currency" => "USD",
      "exchange_rate" => "0.9204081633", "raw" => raw }, item)
    assert BankEvidence::Item.new(item, default_currency: "EUR").valid?
  end

  test "credits name the debtor, sign decides a missing indicator and pending lines are provisional evidence" do
    credit = BankEvidence::EnableBankingFormat.item("booking_date" => "2026-11-01T10:00:00Z", "credit_debit_indicator" => "CRDT",
      "transaction_amount" => { "amount" => "1200", "currency" => "EUR" }, "debtor_name" => "ACME SL", "entry_reference" => "ER-9")
    assert_equal [ "2026-11-01", "credit", "ACME SL", "ER-9" ], credit.values_at("booked_on", "direction", "counterparty_name", "bank_reference")

    signed = BankEvidence::EnableBankingFormat.item("booking_date" => "2026-11-01", "transaction_amount" => { "amount" => "-3.20", "currency" => "EUR" })
    assert_equal [ "3.20", "debit" ], signed.values_at("amount", "direction")

    pending = BankEvidence::EnableBankingFormat.item("status" => "PDNG", "booking_date" => "2026-11-01", "transaction_amount" => { "amount" => "-9.99", "currency" => "EUR" })
    assert_equal [ "2026-11-01", true ], pending.values_at("booked_on", "pending")
    assert_not BankEvidence::EnableBankingFormat.item("status" => "BOOK", "booking_date" => "2026-11-01", "transaction_amount" => { "amount" => "1", "currency" => "EUR" }).key?("pending")

    undated = BankEvidence::EnableBankingFormat.item({ "status" => "PDNG", "transaction_amount" => { "amount" => "5", "currency" => "EUR" } }, Date.new(2026, 12, 18))
    assert_equal "2026-12-18", undated["booked_on"]
  end
end
