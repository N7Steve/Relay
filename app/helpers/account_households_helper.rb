module AccountHouseholdsHelper
  def household_money(report, amount)
    format_money(report.money(amount))
  end

  def household_category_share(report, row, user_id)
    return household_money(report, row.shares[user_id]) unless row.proportions

    row.proportions[user_id]&.to_s || t("account_households.show.no_share")
  end

  def household_purpose_options
    HouseholdContribution::PURPOSES.map { |purpose| [ t("account_households.purposes.#{purpose}"), purpose ] }
  end

  def household_member_options(account)
    account.household_members.includes(:user).map { |member| [ member.user.display_name, member.user_id ] }
  end

  # Outflows of the account in the period, for linking a specific contribution.
  def household_expense_options(account, period, selected:)
    entries = account.entries.where(entryable_type: "Transaction", excluded: false).where("entries.amount > 0").excluding_split_parents
    @household_expense_entries ||= entries.where(date: period.start_date..period.end_date).includes(entryable: :transfer_as_outflow)
      .order(date: :desc, id: :asc).lazy.select { |entry| Account::Household.expense?(entry) }.first(100)
    options = @household_expense_entries.dup
    options << selected.entry if selected && options.none? { |entry| entry.entryable_id == selected.id }
    options.map { |entry| [ "#{l(entry.date, format: :short)} · #{entry.name} · #{format_money(entry.amount_money)}", entry.entryable_id ] }
  end

  def household_month_path(account, period, offset)
    household_path(account_id: account.id, month: (period.start_date + offset.months).iso8601)
  end
end
