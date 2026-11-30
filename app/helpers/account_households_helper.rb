module AccountHouseholdsHelper
  def household_money(report, amount)
    format_money(report.money(amount))
  end

  def household_purpose_options
    HouseholdContribution::PURPOSES.map { |purpose| [ t("account_households.purposes.#{purpose}"), purpose ] }
  end

  def household_member_options(account)
    account.household_members.includes(:user).map { |member| [ member.user.display_name, member.user_id ] }
  end

  # Outflows of the account in the period, for linking a specific contribution.
  def household_expense_options(account, period)
    account.entries.where(entryable_type: "Transaction", date: period.start_date..period.end_date).where("entries.amount > 0")
      .order(date: :desc).limit(100).map { |entry| [ "#{l(entry.date, format: :short)} · #{entry.name} · #{format_money(entry.amount_money)}", entry.entryable_id ] }
  end

  def household_balance_class(amount)
    return "text-primary" if amount.zero?
    amount.positive? ? "text-success" : "text-destructive"
  end

  def household_month_path(account, period, offset)
    account_household_path(account, month: (period.start_date + offset.months).iso8601)
  end
end
