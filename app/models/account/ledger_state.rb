# A short token for the balance-relevant state of an account's movements:
# which entries exist and their dates, amounts, currencies and split
# structure. Names, categories, tags and notes are left out, so curating a
# movement does not invalidate a balance verification; adding, deleting or
# re-dating one, or changing an amount, does.
class Account::LedgerState
  EMPTY = "v1:empty"

  def self.tokens(account_ids, through: nil)
    ids = Array(account_ids).uniq
    return {} if ids.empty?

    scope = Entry.where(account_id: ids)
    scope = scope.where("entries.date <= ?", through) if through
    found = scope.group(:account_id).pluck(:account_id, Arel.sql(<<~SQL.squish)).to_h
      md5(string_agg(entries.id::text || ':' || entries.date::text || ':' || entries.amount::text || ':' || entries.currency
        || ':' || entries.entryable_type || ':' || COALESCE(entries.parent_entry_id::text, ''), ',' ORDER BY entries.id))
    SQL
    ids.index_with { |id| found[id] ? "v1:#{found[id]}" : EMPTY }
  end

  def self.token(account, through: nil)
    tokens([ account.id ], through: through).fetch(account.id)
  end
end
