# Divides a household account's activity among its members for a period.
#
# - Expenses are outflows that are not transfers, plus loan payments (including
#   confirmed transfers into a loan across a cashflow boundary). Each is shared
#   by its own members (Transaction#household_user_ids) or by all members by weight.
# - Contributions are the recorded HouseholdContribution inflows.
# - Withdrawals are transfers back to an account a member owns.
# - Categorized inflows that are neither transfers nor contributions are
#   refunds and reduce their category. Any other inflow stays pending review.
#
# Amounts are in the account currency. Balances are contributions minus
# withdrawals minus the member's share; a positive balance means the member
# has put in more than their part.
class Account::Household::Report
  Member = Struct.new(:user, :weight, :contributed_common, :contributed_specific, :withdrawn, :share, keyword_init: true) do
    def contributed = contributed_common + contributed_specific
    def balance = contributed - withdrawn - share
  end
  Category = Struct.new(:category, :amount, :shares, keyword_init: true)

  attr_reader :account, :period

  def initialize(account, period:)
    @account = account
    @period = period
  end

  def currency
    account.currency
  end

  def members
    compute
    @members.values
  end

  def member_for(user)
    compute
    @members[user&.id]
  end

  def categories
    compute
    @categories.values.sort_by { |row| -row.amount }
  end

  def expenses = compute && @totals[:expenses]
  def contributions_common = compute && @totals[:contributions_common]
  def contributions_specific = compute && @totals[:contributions_specific]
  def contributions = contributions_common + contributions_specific
  def withdrawals = compute && @totals[:withdrawals]
  def pending_amount = compute && @totals[:pending_amount]
  def pending_count = compute && @totals[:pending_count]

  def money(amount)
    Money.new(amount, currency)
  end

  def as_json(*)
    {
      account_id: account.id, account_name: account.name, currency: currency,
      start_date: period.start_date.iso8601, end_date: period.end_date.iso8601,
      totals: { expenses: decimal(expenses), contributions: decimal(contributions), contributions_common: decimal(contributions_common),
        contributions_specific: decimal(contributions_specific), withdrawals: decimal(withdrawals),
        pending_amount: decimal(pending_amount), pending_count: pending_count },
      members: members.map do |member|
        { user_id: member.user.id, name: member.user.display_name, share_weight: member.weight,
          contributed: decimal(member.contributed), contributed_common: decimal(member.contributed_common),
          contributed_specific: decimal(member.contributed_specific), withdrawn: decimal(member.withdrawn),
          share: decimal(member.share), balance: decimal(member.balance) }
      end,
      categories: categories.map do |row|
        { category_id: row.category&.id, category_name: row.category&.name, amount: decimal(row.amount),
          shares: row.shares.transform_values { |value| decimal(value) } }
      end
    }
  end

  private
    def compute
      return true if @computed
      weights = household_weights
      users = User.where(id: weights.keys).index_by(&:id)
      @members = weights.to_h do |user_id, weight|
        [ user_id, Member.new(user: users.fetch(user_id), weight: weight, contributed_common: 0.to_d, contributed_specific: 0.to_d, withdrawn: 0.to_d, share: 0.to_d) ]
      end
      @categories = {}
      @totals = Hash.new(0.to_d).merge(pending_count: 0)
      contributions = account.household_contributions.where(inflow_transaction_id: transactions.map(&:id)).index_by(&:inflow_transaction_id)

      entries.each do |entry|
        transaction = entry.transaction
        amount = amount_in_currency(entry)
        transfer = transaction.paired_transfer
        if entry.amount.negative?
          if (contribution = contributions[transaction.id])
            add_contribution(contribution, -amount)
          elsif transfer.nil? && transaction.category_id.present?
            add_expense(transaction, amount)
          else
            @totals[:pending_amount] += -amount
            @totals[:pending_count] += 1
          end
        elsif transfer.nil? || transaction.kind == "loan_payment" || (transfer.confirmed? && transfer.to_account&.loan?)
          add_expense(transaction, amount)
        elsif (member = @members[transaction.transfer_counterparty_owner&.id])
          member.withdrawn += amount
          @totals[:withdrawals] += amount
        end
      end
      @computed = true
    end

    def add_contribution(contribution, amount)
      member = @members[contribution.contributor_id]
      if contribution.purpose == "specific"
        @totals[:contributions_specific] += amount
        member.contributed_specific += amount if member
      else
        @totals[:contributions_common] += amount
        member.contributed_common += amount if member
      end
    end

    def add_expense(transaction, amount)
      @totals[:expenses] += amount
      category = top_level(transaction.category)
      row = (@categories[category&.id] ||= Category.new(category: category, amount: 0.to_d, shares: Hash.new(0.to_d)))
      row.amount += amount
      weights, total = split(transaction)
      weights.each do |user_id, weight|
        value = amount * weight / total
        row.shares[user_id] += value
        @members[user_id].share += value
      end
    end

    # Weights of the members sharing it (those named on the movement, else
    # everyone) and their total. Multiplying before dividing keeps exact parts.
    def split(transaction)
      weights = household_weights
      selected = Array(transaction.household_user_ids) & weights.keys
      selected = weights.keys if selected.empty?
      [ weights.slice(*selected), selected.sum { |user_id| weights[user_id] }.to_d ]
    end

    def household_weights
      @household_weights ||= account.household_weights
    end

    def top_level(category)
      category&.parent || category
    end

    def entries
      @entries ||= account.entries.where(entryable_type: "Transaction", excluded: false, date: period.start_date..period.end_date)
        .excluding_split_parents.includes(entryable: [ { category: :parent }, :transfer_as_inflow, :transfer_as_outflow ]).order(:date, :id).to_a
    end

    def transactions
      entries.map(&:transaction)
    end

    def amount_in_currency(entry)
      return entry.amount if entry.currency == currency
      entry.amount_money.exchange_to(currency, date: entry.date).amount
    end

    def decimal(value)
      value.to_d.round(2).to_s("F")
    end
end
