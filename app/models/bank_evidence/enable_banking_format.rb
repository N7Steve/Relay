# Translates one Enable Banking (PSD2) transaction into the canonical
# BankEvidence::Item contract, keeping the original as `raw`.
#
# Only a format translation: it opens no connection. Pending (PDNG)
# authorizations become items with `pending: true`; without a booking date
# they take their value or transaction date, or `today` when the bank gives none.
module BankEvidence::EnableBankingFormat
  module_function

  def pending?(transaction)
    data = transaction.to_h.with_indifferent_access
    data[:status].to_s.upcase == "PDNG" || data[:_pending] == true
  end

  def item(transaction, today = Date.current)
    data = transaction.to_h.with_indifferent_access
    pending = pending?(data)

    amount_text = (data.dig(:transaction_amount, :amount).presence || data[:amount]).to_s.strip
    credit = case data[:credit_debit_indicator].to_s.upcase
    when "CRDT" then true
    when "DBIT" then false
    else !amount_text.start_with?("-")
    end
    remittance = Array.wrap(data[:remittance_information]).map(&:to_s).map(&:strip).reject(&:empty?)
    counterparty = credit ? party(data, :debtor) : party(data, :creditor)
    code = data[:bank_transaction_code]
    fx = data[:exchange_rate].is_a?(Hash) ? data[:exchange_rate] : {}
    balance = data.dig(:balance_after_transaction, :balance_amount, :amount)

    {
      "booked_on" => date(data[:booking_date].presence || data[:value_date].presence || data[:transaction_date]) || (today.iso8601 if pending),
      "value_date" => date(data[:value_date]),
      "amount" => amount_text.delete_prefix("-").delete_prefix("+").presence,
      "direction" => credit ? "credit" : "debit",
      "currency" => (data.dig(:transaction_amount, :currency).presence || data[:currency]).to_s.upcase.presence,
      "description" => remittance.first || (code.is_a?(Hash) ? code[:description].presence : nil),
      "counterparty_name" => counterparty[:name],
      "counterparty_account" => counterparty[:account],
      "remittance_information" => remittance.join("\n").presence,
      "bank_reference" => (data[:transaction_id].presence || data[:entry_reference].presence)&.to_s,
      "bank_transaction_code" => code.is_a?(Hash) ? [ code[:code], code[:sub_code] ].compact_blank.join("/").presence : nil,
      "merchant_category_code" => data[:merchant_category_code].presence&.to_s,
      "balance_after" => balance.presence&.to_s,
      "original_amount" => fx.dig(:instructed_amount, :amount).presence&.to_s&.delete_prefix("-"),
      "original_currency" => (fx.dig(:instructed_amount, :currency).presence || fx[:source_currency].presence)&.to_s&.upcase,
      "exchange_rate" => rate(fx[:exchange_rate]),
      "pending" => (true if pending),
      "raw" => transaction.to_h
    }.compact
  end

  def party(data, role)
    account = data[:"#{role}_account"]
    account = account.is_a?(Hash) ? (account[:iban].presence || account.dig(:other, :identification).presence) : nil
    name = data[role].is_a?(Hash) ? data[role][:name].presence : nil
    { name: (name || data[:"#{role}_name"].presence)&.to_s, account: account&.to_s }
  end

  # The canonical contract keeps ten decimals; the exact rate stays in `raw`.
  def rate(value)
    number = BigDecimal(value.to_s, exception: false)
    number.round(10).to_s("F") if number&.finite? && number.positive?
  end

  # PSD2 dates are YYYY-MM-DD; timestamps keep only their calendar day.
  def date(value)
    value.to_s[/\A\d{4}-\d{2}-\d{2}/]
  end
end
