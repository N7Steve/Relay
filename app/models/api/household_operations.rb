# frozen_string_literal: true

# Household accounts through the shared API/MCP adapter. Membership divides
# costs only; every lookup still goes through the actor's account permissions.
module Api::HouseholdOperations
  def get_household(args)
    household_json(account(args.fetch("account_id")))
  end

  def set_household_members(args)
    record = account(args.fetch("account_id"), :write)
    eligible = household_eligible_users(record).map(&:id)
    rows = args.fetch("members").map { |row| { user_id: row.fetch("user_id"), share_weight: row.fetch("share_weight", 1) } }
    invalid!("members contains unavailable users") unless rows.all? { |row| eligible.include?(row[:user_id]) }
    record.replace_household_members!(rows)
    household_json(record.reload)
  rescue ArgumentError => error
    invalid!(error.message)
  end

  # The household page: wealth of the members, each member's lifetime position
  # in the selected account's common fund, the common contributions month by
  # month, and the month's adjustments and expenses. history_start_date picks
  # where the wealth history begins (default one year ago; an early date returns
  # it from the first recorded balance).
  def get_household_overview(args)
    period = report_period(args)
    history_start = Api::Input.date(args["history_start_date"], name: "history_start_date") if args["history_start_date"].present?
    dashboard = Account::Household::Dashboard.new(user, period: period, account_id: args["account_id"], history_start: history_start)
    accounts = dashboard.activity_accounts.select { |record| access.allowed?(record, :read) }
    selected = dashboard.account if dashboard.account && accounts.include?(dashboard.account)
    { currency: dashboard.currency, start_date: period.start_date.iso8601, end_date: period.end_date.iso8601,
      account_id: selected&.id,
      accounts: accounts.map { |record| { account_id: record.id, name: record.name, currency: record.currency, capabilities: access.account_capabilities(record) } },
      wealth_accounts: dashboard.wealth_accounts?,
      portfolio: household_converted { dashboard.portfolio&.transform_values { |money| money.amount.to_d.to_s("F") } },
      history: household_converted { household_history_json(dashboard.history) },
      lifetime: selected && household_converted { household_lifetime_json(dashboard.lifetime_report) },
      contribution_months: selected ? household_converted { household_contribution_months_json(dashboard.contribution_months) } : [],
      adjustments: selected ? dashboard.adjustments.includes(:account, entryable: :tags).map { |entry| entry_json(entry) } : [],
      expenses: selected ? household_expense_options(selected, period) : [] }
  end

  # Records every contribution of the period whose contributor is unambiguous:
  # confirmed transfers from a member's own account, as common.
  def record_suggested_household_contributions(args)
    record = household_account(args.fetch("account_id"))
    access.require_account!(record, :write)
    recorded = HouseholdContribution.record_suggested!(record, period: report_period(args))
    recorded.flat_map(&:legs).each { |transaction| transaction.entry.sync_account_later }
    { recorded: recorded.size, contributions: recorded.map { |row| household_contribution_json(row.reload) } }
  end

  def get_household_report(args)
    household_account(args.fetch("account_id")).household_report(period: report_period(args)).as_json
  end

  def list_household_contributions(args)
    record = household_account(args.fetch("account_id"))
    scope = record.household_contributions.chronological.includes(:contributor, inflow_transaction: :entry)
    scope = scope.where(contributor_id: args["contributor_id"]) if args["contributor_id"]
    scope = scope.where(purpose: args["purpose"]) if args["purpose"]
    scope = scope.where("entries.date >= ?", date(args["start_date"])) if args["start_date"]
    scope = scope.where("entries.date <= ?", date(args["end_date"])) if args["end_date"]
    paginate(scope, args) { |row| household_contribution_json(row) }
  end

  def list_household_contribution_candidates(args)
    record = household_account(args.fetch("account_id"))
    scope = HouseholdContribution.candidates_for(record)
    scope = scope.where("entries.date >= ?", date(args["start_date"])) if args["start_date"]
    scope = scope.where("entries.date <= ?", date(args["end_date"])) if args["end_date"]
    paginate(scope.order(date: :desc, id: :asc), args) do |entry|
      entry_json(entry).merge("suggested_contributor_id" => HouseholdContribution.suggested_contributor(entry)&.id,
        "is_transfer" => entry.transaction.paired_transfer.present?)
    end
  end

  def record_household_contribution(args)
    entry = transaction_entry(args.fetch("transaction_id"), :write)
    record = household_account(entry.account_id)
    contributor = record.household_members.find_by(user_id: args.fetch("contributor_id"))&.user
    invalid!("contributor_id must be a household member") unless contributor
    contribution = record.household_contributions.find_or_initialize_by(inflow_transaction_id: entry.entryable_id)
    contribution.contributor = contributor
    contribution.purpose = args["purpose"] if args.key?("purpose")
    contribution.notes = args["notes"] if args.key?("notes")
    if args.key?("funded_transaction_id")
      funded = args["funded_transaction_id"] && transaction_entry(args["funded_transaction_id"], :read)
      invalid!("funded_transaction_id must be an outflow of the same account") if funded && funded.account_id != record.id
      contribution.funded_transaction = funded&.transaction
    end
    invalid!(contribution.errors.full_messages.to_sentence) unless contribution.save
    contribution.legs.each { |transaction| transaction.entry.sync_account_later }
    household_contribution_json(contribution.reload)
  end

  # Unticks "Aportación al hogar": the inflow stops counting as a contribution
  # and is not recorded again automatically.
  def delete_household_contribution(args)
    entry = transaction_entry(args.fetch("transaction_id"), :write)
    household_account(entry.account_id)
    invalid!("Only inflows can be household contributions") unless entry.amount.negative?
    HouseholdContribution.decline!(entry.transaction)
    { deleted: true, declined: true, movements_deleted: false }
  end

  def set_transaction_household_split(args)
    entry = transaction_entry(args.fetch("transaction_id"), :write)
    household_account(entry.account_id)
    edit_policy(entry).authorize_change!(%w[household_user_ids])
    transaction = entry.transaction
    invalid!(transaction.errors.full_messages.to_sentence) unless transaction.update(household_user_ids: args.fetch("user_ids"))
    entry_json(entry.reload)
  end

  private
    # The "Aportación al hogar" state of a movement: the household inflow it is
    # (or, for a confirmed transfer, the leg it pays into), whether that inflow
    # counts as a contribution, who made it and whether it was declined.
    # nil when the movement does not reach a household account.
    def household_contribution_json_for(entry)
      transaction = entry.transaction
      inflow = if entry.amount.negative? && entry.account&.household?
        transaction
      elsif (transfer = transaction.transfer_as_outflow)&.confirmed? && transfer.inflow_transaction.entry&.account&.household?
        transfer.inflow_transaction
      end
      return unless inflow

      contribution = inflow.recorded_household_contribution
      { account_id: inflow.entry.account_id, inflow_transaction_id: inflow.id, contribution: contribution.present?,
        contributor_id: contribution&.contributor_id, purpose: contribution&.purpose,
        suggested_contributor_id: contribution ? nil : HouseholdContribution.suggested_contributor(inflow.entry)&.id,
        declined: inflow.household_contribution_declined? }
    end

    def household_account(id)
      record = account(id)
      invalid!("Account is not a household account") unless record.household?
      record
    end

    def household_eligible_users(record)
      family.users.where(id: [ record.owner_id, *record.account_shares.pluck(:user_id), *record.household_members.pluck(:user_id) ].compact).order(:created_at, :id).to_a
    end

    # Contributions are named after their contributor ("Aportación · Daniel"),
    # so there is no single contribution name to expose. avatar_key changes
    # with the member's picture (GET /api/v1/users/:id/avatar?v=avatar_key).
    def household_json(record)
      { account_id: record.id, account_name: record.name, currency: record.currency, household: record.household?,
        members: record.household_members.includes(user: { profile_image_attachment: :blob }).map do |member|
          avatar = member.user.profile_image
          { user_id: member.user_id, name: member.user.display_name, initials: member.user.initials, share_weight: member.share_weight,
            avatar_key: avatar.attached? ? avatar.blob.checksum : nil }
        end,
        eligible_users: household_eligible_users(record).map { |candidate| { user_id: candidate.id, name: candidate.display_name } },
        contribution_marker: I18n.t("households.contribution_marker", locale: record.family.locale),
        capabilities: access.account_capabilities(record) }
    end

    def household_converted
      yield
    rescue Money::ConversionError
      nil
    end

    def household_history_json(series)
      return unless series

      trend = series.trend
      amount = ->(value) { (value.is_a?(Money) ? value.amount : value).to_d.to_s("F") }
      { start_date: series.start_date.iso8601, end_date: series.end_date.iso8601,
        points: series.values.map { |point| { date: point.date.iso8601, value: amount.call(point.value) } },
        trend: trend && { current: amount.call(trend.current), previous: amount.call(trend.previous), value: amount.call(trend.value),
          percent: trend.percent.to_f.finite? ? trend.percent.to_f.round(1) : nil, favorable_direction: trend.favorable_direction } }
    end

    # Each member's global position in the common fund: shortfall is what they
    # still owe to match the member who put in most (by weight), ahead how far
    # that member leads the next one.
    def household_lifetime_json(report)
      amount = ->(value) { value.to_d.to_s("F") }
      { start_date: report.period.start_date.iso8601, end_date: report.period.end_date.iso8601, currency: report.currency,
        members: report.members.map do |member|
          status = report.common_fund_status(member)
          { user_id: member.user.id, name: member.user.display_name, share_weight: member.weight,
            contributed: amount.call(member.contributed), contributed_common: amount.call(member.contributed_common),
            contributed_specific: amount.call(member.contributed_specific), withdrawn: amount.call(member.withdrawn),
            shortfall: amount.call(status[:pending]), ahead: amount.call(status[:ahead]) }
        end }
    end

    def household_contribution_months_json(months)
      months.map do |row|
        { month: row[:month].iso8601, members: row[:members].transform_values { |value| value.to_d.to_s("F") } }
      end
    end

    # Outflows of the period a specific contribution can fund (newest first).
    def household_expense_options(record, period)
      record.entries.where(entryable_type: "Transaction", excluded: false, date: period.start_date..period.end_date)
        .where("entries.amount > 0").excluding_split_parents.includes(entryable: :transfer_as_outflow)
        .order(date: :desc, id: :asc).lazy.select { |entry| Account::Household.expense?(entry) }.first(100)
        .map { |entry| { transaction_id: entry.entryable_id, name: entry.name, date: entry.date.iso8601, amount: entry.amount.to_d.to_s("F"), currency: entry.currency } }
    end

    def household_contribution_json(row)
      transfer = row.transfer
      source = transfer&.from_account
      transfer = nil unless source && access.allowed?(source, :read)
      { id: row.id, account_id: row.account_id, transaction_id: row.inflow_transaction_id, contributor_id: row.contributor_id,
        contributor_name: row.contributor.display_name, purpose: row.purpose, notes: row.notes, excluded: row.entry.excluded?,
        funded_transaction_id: row.funded_transaction_id, date: row.date.iso8601,
        amount: row.amount_money.amount.to_d.to_s("F"), currency: row.entry.currency,
        transfer_id: transfer&.id, source_transaction_id: transfer&.outflow_transaction_id,
        source_account_id: transfer&.from_account&.id }
    end
end
