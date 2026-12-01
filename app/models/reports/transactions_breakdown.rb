# Income, expenses and transfers of a period grouped by category, the way the
# reports' transactions breakdown shows them, plus the market movements of
# managed portfolios and the monthly CSV export. Shared by the classic reports
# and the API so both read the same figures.
class Reports::TransactionsBreakdown
  ENTRY_PREVIEW_LIMIT = 10
  SORT_KEYS = %w[amount count].freeze
  SORT_DIRECTIONS = %w[asc desc].freeze
  FILTER_KEYS = %i[filter_category_id filter_tag_id filter_account_id filter_amount_min filter_amount_max filter_date_start filter_date_end].freeze

  # accounts: optional scope that narrows the user's finance accounts further
  # (the API passes the accounts its credential may read).
  # filters: the classic report filters (FILTER_KEYS), all optional.
  def initialize(family, user:, period:, accounts: nil, filters: {}, adjust_shared_expenses: false, activity: nil)
    @family = family
    @user = user
    @period = period
    @accounts = accounts
    @filters = filters.to_h.symbolize_keys.slice(*FILTER_KEYS).compact_blank
    @adjust_shared_expenses = adjust_shared_expenses
    @activity = activity || Reports::Activity.new(family, user: user, accounts: accounts)
  end

  # Category groups (income, expense and transfer), each with its
  # subcategories and, for subcategories, their largest entries.
  def groups(sort_by: "amount", sort_direction: "desc")
    sort_by = SORT_KEYS.include?(sort_by.to_s) ? sort_by.to_s : "amount"
    sort_direction = SORT_DIRECTIONS.include?(sort_direction.to_s) ? sort_direction.to_s : "desc"
    sort_logic = ->(item) do
      value = (sort_by == "count") ? item[:count] : item[:total]
      sort_direction == "asc" ? (value || 0) : -(value || 0)
    end

    grouped_data = build_groups

    grouped_data.values.map do |parent_data|
      subcategories = parent_data[:subcategories].values.map do |subcategory|
        entries = subcategory[:entries]
          .sort_by { |record| [ -record[:amount], -record[:entry].date.jd, record[:entry].id.to_s ] }
          .first(ENTRY_PREVIEW_LIMIT)

        subcategory.merge(entries: entries)
      end.sort_by(&sort_logic)

      parent_data.except(:records).merge(subcategories: subcategories)
    end.sort_by(&sort_logic)
  end

  # Every entry behind one row of #groups (a category, a transfer pair or a
  # built-in bucket, or one of its subcategories), newest first, so a report
  # can list what the row's count and total are made of. nil when the period
  # has no such row.
  def group_entries(key:, type:, subcategory_id: nil)
    group = build_groups.values.find { |row| row[:category_id].to_s == key.to_s && row[:type] == type.to_s }
    return unless group

    records = subcategory_id.present? ? group[:subcategories][subcategory_id.to_s]&.fetch(:entries) : group[:records]
    records&.sort_by { |record| [ -record[:entry].date.jd, -record[:amount], record[:entry].id.to_s ] }
  end

  # One row per managed portfolio with its market movement in the period.
  # Computed performance has no custom category, tag or entry amount.
  def valuations
    return [] if %i[filter_category_id filter_tag_id filter_amount_min filter_amount_max].any? { |key| @filters[key].present? }

    start_date = [ @period.start_date, filter_date(:filter_date_start) ].compact.max
    end_date = [ @period.end_date, filter_date(:filter_date_end) ].compact.min
    return [] if start_date > end_date

    rows = @activity.investment_returns_by_account(period: Period.custom(start_date: start_date, end_date: end_date))
    rows = rows.select { |account, _| account.id == @filters[:filter_account_id] } if @filters[:filter_account_id].present?
    rows.reject { |_, amount| amount.zero? }.sort_by { |_, amount| -amount.amount }
      .map { |account, amount| { account: account, amount: amount } }
  end

  # Income and expense categories with their amount per (custom) month.
  def monthly
    months = []
    current_month_start = @family.custom_month_start_for(@period.start_date)
    while current_month_start <= @period.end_date
      months << current_month_start
      current_month_start += 1.month
    end

    breakdown = {}
    cash_transactions.includes(entry: :account, category: []).each do |transaction|
      entry = transaction.entry
      type = if transaction.kind.in?(%w[transfer_to_excluded transfer_from_excluded])
        "transfer"
      elsif transaction.kind == "loan_payment" || entry.amount > 0
        "expense"
      else
        "income"
      end

      category_name = if transaction.kind.in?(%w[transfer_to_excluded transfer_from_excluded]) && transaction.transfer
        "#{transaction.transfer.outflow_transaction.entry.account.name} -> #{transaction.transfer.inflow_transaction.entry.account.name}"
      else
        transaction.category&.name || "Uncategorized"
      end
      month_key = @family.custom_month_start_for(entry.date)
      converted_amount = family_amount(entry)

      key = [ category_name, type ]
      breakdown[key] ||= { category: category_name, type: type, months: {}, total: 0 }
      breakdown[key][:months][month_key] ||= 0
      breakdown[key][:months][month_key] += converted_amount
      breakdown[key][:total] += converted_amount
    end

    result = breakdown.values
    {
      months: months,
      income: result.select { |row| row[:type] == "income" }.sort_by { |row| -row[:total] },
      expenses: result.select { |row| row[:type] == "expense" }.sort_by { |row| -row[:total] }
    }
  end

  def csv_filename
    "transactions_breakdown_#{@period.start_date.strftime('%Y%m%d')}_to_#{@period.end_date.strftime('%Y%m%d')}.csv"
  end

  # Category rows by month with totals, in income and expense sections.
  def to_csv(data = monthly)
    require "csv"

    format = ->(amount) { Money.new(amount, @family.currency).format }
    CSV.generate do |csv|
      month_headers = data[:months].map { |month| (month + 15.days).strftime("%b %Y") }
      csv << [ "Category" ] + month_headers + [ "Total" ]

      [ [ "INCOME", "TOTAL INCOME", data[:income] ], [ "EXPENSES", "TOTAL EXPENSES", data[:expenses] ] ].each do |title, total_title, rows|
        next if rows.empty?

        csv << [ title ] + Array.new(month_headers.length + 1, "")
        rows.each do |row|
          csv << [ csv_text(row[:category]) ] + data[:months].map { |month| format.call(row[:months][month] || 0) } + [ format.call(row[:total]) ]
        end
        csv << [ total_title ] + data[:months].map { |month| format.call(rows.sum { |row| row[:months][month] || 0 }) } + [ format.call(rows.sum { |row| row[:total] }) ]
        csv << [] if title == "INCOME"
      end
    end
  end

  private
    # Income, expense and transfer rows keyed by [parent id, type], with
    # every entry (records) and subcategories holding their own entries.
    def build_groups
      # Structure: { [parent_category_id, type] => { parent_data, subcategories: { subcategory_id => data } } }
      grouped_data = {}

      transactions = cash_transactions.includes(:merchant, entry: :account, category: :parent)
      trades = Trade
        .joins(:entry)
        .joins(entry: :account)
        .where(accounts: { family_id: @family.id })
        .merge(Account.data_visible)
        .merge(Account.included_in_reports)
        .where(entries: { entryable_type: "Trade", excluded: false, date: @period.date_range })
        .includes(entry: :account, category: :parent)
      trades = apply_entry_filters(exclude_tax_advantaged_accounts(trades))
      trades = trades.none if @filters[:filter_tag_id].present?

      transactions.each { |transaction| add_entry(grouped_data, transaction.category, transaction.entry, transaction, false) }
      trades.each { |trade| add_entry(grouped_data, trade.category, trade.entry, trade, true) }
      grouped_data
    end

    # Transactions the cash reports count (no one-time, CC payments, performance
    # entries of managed portfolios or tax-advantaged accounts), filtered.
    def cash_transactions
      transactions = Transaction
        .joins(:entry)
        .joins(entry: :account)
        .where(accounts: { family_id: @family.id })
        .merge(Account.data_visible)
        .merge(Account.included_in_reports)
        .where(entries: { entryable_type: "Transaction", excluded: false, date: @period.date_range })
        .budget_reportable
      transactions = apply_entry_filters(exclude_tax_advantaged_accounts(transactions))
      transactions = transactions.joins(:taggings).where(taggings: { tag_id: (@user ? @family.personal_tags_for(@user) : @family.tags).where(id: @filters[:filter_tag_id]).select(:id) }) if @filters[:filter_tag_id].present?
      transactions.where(id: @activity.cash_transactions.select(:id))
    end

    def add_entry(grouped_data, category, entry, entryable, is_trade)
      kind = is_trade ? "trade" : entryable.kind
      type = if kind.in?(%w[transfer_to_excluded transfer_from_excluded])
        "transfer"
      elsif (!is_trade && kind == "loan_payment") || entry.amount > 0
        "expense"
      else
        "income"
      end
      converted_amount = family_amount(entry)
      converted_amount = entryable.personal_expense_amount(converted_amount) if @adjust_shared_expenses && !is_trade && type == "expense"
      record = { entry: entry, amount: converted_amount, merchant: is_trade ? nil : entryable.merchant, show_merchant: !is_trade,
        transaction: (entryable unless is_trade), category: category }

      if kind.in?(%w[transfer_to_excluded transfer_from_excluded])
        transfer = entryable.transfer
        if transfer && transfer.outflow_transaction && transfer.inflow_transaction
          outflow_acc = transfer.outflow_transaction.entry.account
          inflow_acc = transfer.inflow_transaction.entry.account
          color_class = kind == "transfer_to_excluded" ? "text-destructive" : "text-success"
          transfer_id = "transfer_#{outflow_acc.id}_#{inflow_acc.id}"
          parent_key = [ transfer_id, type ]
          grouped_data[parent_key] ||= category_group(transfer_id, "Transfer", "#9CA3AF", "arrow-right-left", type, color_class: color_class)
            .merge(outflow_account: outflow_acc, inflow_account: inflow_acc)
        else
          parent_key = [ :transfer_fallback, type ]
          fallback = Category.transfer_to_excluded
          grouped_data[parent_key] ||= category_group(:transfer_fallback, fallback.name, fallback.color, fallback.lucide_icon, type)
        end
      elsif category.nil?
        if is_trade
          parent_key = [ :other_investments, type ]
          other = Category.other_investments
          grouped_data[parent_key] ||= category_group(:other_investments, other.name, other.color, other.lucide_icon, type, filter_value: other.name)
        else
          parent_key = [ :uncategorized, type ]
          none = Category.uncategorized
          grouped_data[parent_key] ||= category_group(:uncategorized, none.name, none.color, none.lucide_icon, type, filter_value: none.filter_value)
        end
      elsif category.parent_id.present?
        parent = category.parent
        parent_key = [ parent.id, type ]
        grouped_data[parent_key] ||= category_group(parent.id, parent.name, parent.color || Category::UNCATEGORIZED_COLOR, parent.lucide_icon, type, filter_value: parent.filter_value)

        subcategory = grouped_data[parent_key][:subcategories][category.id] ||= subcategory_group(category)
        subcategory[:count] += 1
        subcategory[:total] += converted_amount
        subcategory[:has_transactions] = true unless is_trade
        subcategory[:entries] << record
      else
        parent_key = [ category.id, type ]
        grouped_data[parent_key] ||= category_group(category.id, category.name, category.color || Category::UNCATEGORIZED_COLOR, category.lucide_icon, type, filter_value: category.filter_value)
      end

      grouped_data[parent_key][:records] << record
      grouped_data[parent_key][:count] += 1
      grouped_data[parent_key][:total] += converted_amount
      grouped_data[parent_key][:has_transactions] = true unless is_trade
    end

    def category_group(id, name, color, icon, type, filter_value: name, color_class: nil)
      { category_id: id, category_name: name, category_filter_value: filter_value, category_color: color, category_icon: icon,
        type: type, color_class: color_class, total: 0, count: 0, has_transactions: false, subcategories: {}, records: [] }
    end

    def subcategory_group(category)
      { category_id: category.id, category_name: category.name, category_filter_value: category.filter_value,
        category_color: category.color || Category::UNCATEGORIZED_COLOR, category_icon: category.lucide_icon,
        total: 0, count: 0, has_transactions: false, entries: [] }
    end

    def family_amount(entry)
      Money.new(entry.amount.abs, entry.currency).exchange_to(@family.currency).amount
    rescue Money::ConversionError
      entry.amount.abs
    end

    def exclude_tax_advantaged_accounts(scope)
      ids = @family.tax_advantaged_account_ids
      ids.blank? ? scope : scope.where.not(accounts: { id: ids })
    end

    # Entry filters are shared; only transactions have stored custom categories.
    def apply_entry_filters(scope)
      account_ids = @user&.finance_accounts&.pluck(:id) || []
      account_ids &= @accounts.pluck(:id) if @accounts
      scope = scope.where(entries: { account_id: account_ids })

      if @filters[:filter_category_id].present?
        return scope.none if scope.klass == Trade

        category_id = @filters[:filter_category_id]
        # Scope to family's categories to prevent cross-family data access
        subcategory_ids = @family.categories.where(parent_id: category_id).pluck(:id)
        scope = scope.where(category_id: [ category_id ] + subcategory_ids)
      end

      scope = scope.where(entries: { account_id: @filters[:filter_account_id] }) if @filters[:filter_account_id].present?
      scope = scope.where("ABS(entries.amount) >= ?", @filters[:filter_amount_min].to_f) if @filters[:filter_amount_min].present?
      scope = scope.where("ABS(entries.amount) <= ?", @filters[:filter_amount_max].to_f) if @filters[:filter_amount_max].present?

      filter_start, filter_end = filter_date(:filter_date_start), filter_date(:filter_date_end)
      scope = scope.where("entries.date >= ?", filter_start) if filter_start && filter_start >= @period.start_date
      scope = scope.where("entries.date <= ?", filter_end) if filter_end && filter_end <= @period.end_date
      scope
    end

    def filter_date(key)
      Date.parse(@filters[key].to_s) if @filters[key].present?
    rescue Date::Error
      nil
    end

    # Spreadsheet apps run cells starting with = + - @ as formulas.
    def csv_text(value)
      value.to_s.match?(/\A[=+\-@\t\r]/) ? "'#{value}" : value
    end
end
