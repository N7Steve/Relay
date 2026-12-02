# Divides a household account's activity among its members for a period.
#
# - Expenses are outflows that are not transfers, plus loan payments (including
#   confirmed transfers into a loan across a cashflow boundary). Each is shared
#   by its own members (Transaction#household_user_ids) or by all members by weight.
# - Contributions are the recorded HouseholdContribution inflows.
# - Compensations are outflows that are not expenses and are marked as
#   household adjustments (usually money returned to a member for purchases,
#   errands or an agreed adjustment). They keep their effect on the account
#   balance but never count against what a member owes the fund.
# - Withdrawals are other confirmed transfers back to a member's own account.
# - Other outflows reconcile cash activity without assigning a member's share.
# - Categorized inflows that are neither transfers nor contributions are
#   refunds and reduce their category. Inflows whose contribution was
#   declined are other inflows. Any other inflow stays pending review.
#
# Amounts are in the account currency. There is no agreed monthly amount: the
# common fund status compares each member's common contributions of the period
# with what matches the member who put in most (by weight). Over the lifetime
# period (Account::Household::Dashboard#lifetime_report) that is the member's
# global position in the common fund.
class Account::Household::Report
  Member = Struct.new(:user, :weight, :contributed_common, :contributed_specific, :withdrawn, :compensated, :share,
    keyword_init: true) do
    def contributed = contributed_common + contributed_specific
    def balance = contributed - withdrawn - share
  end
  Category = Struct.new(:category, :amount, :shares, :proportions, keyword_init: true)

  attr_reader :account, :period

  def initialize(account, period:, detail_user: nil)
    @account = account
    @period = period
    @detail_user_id = detail_user&.id
    @expense_units = {} if detail_user
    @units_per_currency = 10**Money::Currency.new(account.currency).default_precision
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

  def common_fund_shortfalls
    # Round down so paying a fractional-cent shortfall cannot raise the target.
    target_per_share = members.map { |member| member.contributed_common.to_r / member.weight }.max
    members.to_h do |member|
      target_units = (target_per_share * member.weight * @units_per_currency).floor
      [ member.user.id, target_units.to_d / @units_per_currency - member.contributed_common ]
    end
  end

  # How far the member who put in most (by weight) is ahead of the next one,
  # by user id; 0 for everyone else and when the top is shared.
  def common_fund_leads
    @common_fund_leads ||= begin
      levels = members.to_h { |member| [ member.user.id, member.contributed_common.to_r / member.weight ] }
      leader = members.max_by { |member| levels.fetch(member.user.id) }
      runner_up = levels.except(leader.user.id).values.max || levels.fetch(leader.user.id)
      lead_units = ((levels.fetch(leader.user.id) - runner_up) * leader.weight * @units_per_currency).floor
      members.to_h { |member| [ member.user.id, member.equal?(leader) ? lead_units.to_d / @units_per_currency : 0.to_d ] }
    end
  end

  # Each member's common fund target for the period, by user id: what matches
  # the member who put in most.
  def common_fund_targets
    @common_fund_targets ||= begin
      shortfalls = common_fund_shortfalls
      members.to_h { |member| [ member.user.id, (member.contributed_common + shortfalls.fetch(member.user.id)).to_d ] }
    end
  end

  def common_fund_status(member)
    target = common_fund_targets.fetch(member.user.id)
    { target: target, pending: [ target - member.contributed_common, 0.to_d ].max, ahead: common_fund_leads.fetch(member.user.id) }
  end

  def categories
    compute
    @categories.values.sort_by { |row| -row.amount }
  end

  def expense_movements(category_id)
    compute
    exact = @expense_units&.fetch(category_id, nil)
    return {} unless exact

    total = (@categories.fetch(category_id).shares.fetch(@detail_user_id, 0) * @units_per_currency).to_i
    reconcile_units(exact, exact.transform_values(&:truncate), total)
      .transform_values { |units| units.to_d / @units_per_currency }
  end

  def expenses = compute && @totals[:expenses]
  def contributions_common = compute && @totals[:contributions_common]
  def contributions_specific = compute && @totals[:contributions_specific]
  def contributions = contributions_common + contributions_specific
  def withdrawals = compute && @totals[:withdrawals]
  def compensations = compute && @totals[:compensations]
  def other_inflows = compute && @totals[:other_inflows]
  def mortgage_paid = compute && @totals[:mortgage_paid]
  def pending_amount = compute && @totals[:pending_amount]
  def pending_count = compute && @totals[:pending_count]
  def other_outflows = compute && @totals[:other_outflows]
  def net_activity = contributions + pending_amount + other_inflows - withdrawals - compensations - expenses - other_outflows

  def money(amount)
    Money.new(amount, currency)
  end

  def as_json(*)
    {
      account_id: account.id, account_name: account.name, currency: currency,
      start_date: period.start_date.iso8601, end_date: period.end_date.iso8601,
      totals: { expenses: decimal(expenses), contributions: decimal(contributions), contributions_common: decimal(contributions_common),
        contributions_specific: decimal(contributions_specific), withdrawals: decimal(withdrawals),
        compensations: decimal(compensations), other_inflows: decimal(other_inflows),
        pending_amount: decimal(pending_amount), pending_count: pending_count, other_outflows: decimal(other_outflows),
        net_activity: decimal(net_activity), mortgage_paid: decimal(mortgage_paid) },
      members: members.map do |member|
        status = common_fund_status(member)
        { user_id: member.user.id, name: member.user.display_name, share_weight: member.weight,
          contributed: decimal(member.contributed), contributed_common: decimal(member.contributed_common),
          contributed_specific: decimal(member.contributed_specific), withdrawn: decimal(member.withdrawn),
          compensated: decimal(member.compensated), share: decimal(member.share), balance: decimal(member.balance),
          common_fund: { target: decimal(status[:target]), pending: decimal(status[:pending]), ahead: decimal(status[:ahead]) } }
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
        [ user_id, Member.new(user: users.fetch(user_id), weight: weight, contributed_common: 0.to_d,
          contributed_specific: 0.to_d, withdrawn: 0.to_d, compensated: 0.to_d, share: 0.to_d) ]
      end
      @categories = {}
      @exact_shares = {}
      @totals = Hash.new(0.to_d).merge(pending_count: 0)

      rounded_amounts.each do |entry, amount|
        transaction = entry.transaction
        transfer = transaction.paired_transfer
        if entry.amount.negative?
          if (contribution = transaction.recorded_household_contribution) && @members.key?(contribution.contributor_id)
            add_contribution(contribution, -amount)
          elsif transaction.household_contribution_declined?
            @totals[:other_inflows] += -amount
          elsif transfer.nil? && !transaction.transfer? && transaction.category_id.present?
            add_expense(entry, amount)
          else
            @totals[:pending_amount] += -amount
            @totals[:pending_count] += 1
          end
        elsif Account::Household.expense?(entry)
          add_expense(entry, amount)
          @totals[:mortgage_paid] += amount if transfer&.to_account&.mortgage_loan?
        elsif transaction.household_adjustment?
          add_compensation(transfer, amount)
        elsif transfer&.confirmed? && (destination = transfer.to_account) && !destination.household? && (member = @members[destination.owner_id])
          member.withdrawn += amount
          @totals[:withdrawals] += amount
        else
          @totals[:other_outflows] += amount
        end
      end
      allocate_category_shares
      @computed = true
    end

    def add_compensation(transfer, amount)
      @totals[:compensations] += amount
      destination = transfer&.confirmed? ? transfer.to_account : nil
      member = destination && !destination.household? ? @members[destination.owner_id] : nil
      member.compensated += amount if member
    end

    def add_contribution(contribution, amount)
      member = @members.fetch(contribution.contributor_id)
      if contribution.purpose == "specific"
        @totals[:contributions_specific] += amount
        member.contributed_specific += amount
      else
        @totals[:contributions_common] += amount
        member.contributed_common += amount
      end
    end

    def add_expense(entry, amount)
      transaction = entry.transaction
      @totals[:expenses] += amount
      category = top_level(transaction.category)
      weights = split_weights(transaction)
      total = weights.values.sum
      proportions = weights.transform_values { |weight| Rational(weight, total) }
      row = (@categories[category&.id] ||= Category.new(category: category, amount: 0.to_d, shares: Hash.new(0.to_d), proportions: proportions))
      row.amount += amount
      row.proportions = nil if row.proportions != proportions
      exact_shares = (@exact_shares[category&.id] ||= Hash.new(0))
      units = (amount * @units_per_currency).to_i
      proportions.each do |user_id, proportion|
        exact_shares[user_id] += units * proportion
      end
      if (proportion = proportions[@detail_user_id])
        (@expense_units[category&.id] ||= {})[entry] = units * proportion
      end
    end

    # Net refunds before rounding, then assign leftover minor units to the
    # largest remainders. Each member total comes from these same category rows.
    def allocate_category_shares
      @categories.each do |category_id, row|
        exact = @exact_shares.fetch(category_id)
        total_units = (row.amount * @units_per_currency).to_i
        whole = reconcile_units(exact, exact.transform_values(&:truncate), total_units, order: @members.keys)
        whole.each do |id, units|
          share = units.to_d / @units_per_currency
          row.shares[id] = share
          @members.fetch(id).share += share
        end
      end
    end

    def rounded_amounts
      converted = entries.each_with_object({}) do |entry, amounts|
        movement = entry.transaction
        next if movement.investment_value_adjustment? || movement.loan_interest?

        amounts[entry] = entry.amount_money.exchange_to(currency, date: entry.date).amount * @units_per_currency
      end
      # Keep the rounded net even when imported or converted entries have fractions of a minor unit.
      units = reconcile_units(converted, converted.transform_values(&:round), converted.values.sum.round)
      units.transform_values { |amount| amount.to_d / @units_per_currency }
    end

    def reconcile_units(exact, rounded, total, order: exact.keys)
      remaining = total - rounded.values.sum
      return rounded if remaining.zero?

      direction = remaining <=> 0
      sorted = order.each_with_index.filter_map do |key, index|
        [ -direction * (exact[key] - rounded[key]), index, key ] if exact.key?(key)
      end.sort
      sorted.first(remaining.abs).each { |_, _, key| rounded[key] += direction }
      rounded
    end

    def split_weights(transaction)
      weights = household_weights
      selected = weights.slice(*Array(transaction.household_user_ids))
      selected.presence || weights
    end

    def household_weights
      @household_weights ||= account.household_weights
    end

    def top_level(category)
      category&.parent || category
    end

    def entries
      @entries ||= account.entries.where(entryable_type: "Transaction", excluded: false, date: period.start_date..period.end_date)
        .excluding_split_parents.includes(entryable: [ :recorded_household_contribution, { category: :parent }, :transfer_as_inflow,
          { transfer_as_outflow: { inflow_transaction: { entry: { account: [ :accountable, :household_members ] } } } } ])
        .order(:date, :id).to_a
    end

    def decimal(value)
      value.to_d.to_s("F")
    end
end
