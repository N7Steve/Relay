# A short token for everything a review point compares in an account's
# movements: the balance-relevant fields of Account::LedgerState plus names,
# notes, exclusion, categories, merchants, kinds, tags and transfer links.
# Two equal tokens mean nobody curated the account in between; it is how an
# applied MCP proposal knows which accounts it touched.
class Account::CurationState
  EMPTY = "c1:empty"

  def self.tokens(account_ids)
    ids = Array(account_ids).uniq
    return {} if ids.empty?

    found = Entry.where(account_id: ids)
      .joins("LEFT JOIN transactions ON entries.entryable_type = 'Transaction' AND transactions.id = entries.entryable_id")
      .group(:account_id).pluck(:account_id, Arel.sql(<<~SQL.squish)).to_h
        md5(string_agg(concat_ws(':', entries.id, entries.date, entries.amount, entries.currency, entries.entryable_type,
          entries.parent_entry_id, entries.excluded, md5(COALESCE(entries.name, '')), md5(COALESCE(entries.notes, '')),
          transactions.category_id, transactions.merchant_id, transactions.kind,
          (SELECT string_agg(taggings.tag_id::text, ',' ORDER BY taggings.tag_id) FROM taggings
            WHERE taggings.taggable_type = 'Transaction' AND taggings.taggable_id = transactions.id),
          (SELECT transfers.id FROM transfers
            WHERE transfers.inflow_transaction_id = transactions.id OR transfers.outflow_transaction_id = transactions.id LIMIT 1)),
          ',' ORDER BY entries.id))
      SQL
    ids.index_with { |id| found[id] ? "c1:#{found[id]}" : EMPTY }
  end
end
