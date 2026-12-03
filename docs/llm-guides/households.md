# Household accounts

A household account is an account shared by several family members (for
example a common account that pays a mortgage). `HouseholdMember` rows decide
who shares it and by what weight; permissions stay in `AccountShare`.

Someone in a household's history (`User#household_history?`: member,
contributor or assigned a movement) is never deleted. Removing them from the
family or purging their user keeps a deactivated record without access, so
contributions, weights and past reports stay as they were; only the whole
family's removal takes it.

## Money in and out

- **Contributions** (`HouseholdContribution`) point at an inflow of the
  household account. A confirmed transfer from a member's own account is
  recorded automatically as a common contribution ("Aportación al hogar" ticked
  by default). Unticking it (`HouseholdContribution.decline!`,
  `delete_household_contribution`) stores
  `transactions.extra["household_contribution_declined"]`, so the transfer is
  never recorded or suggested again until someone records it by hand.
- Relay names a recorded contribution after its contributor's first name
  (both legs, `normalize_legs!`): «Aportación · Daniel» / "Contribution ·
  Daniel" (`HouseholdContribution.name_for`, falling back to the last name or
  the email's local part). Changing the contributor renames it; the backup
  restorer applies the same name to restored legs. It is left without a
  category: `Transaction::EditPolicy` reports
  `locked_by: "household_contribution"` and keeps `name`, `category_id`,
  `merchant_id` and `shared_expense` out of `editable_fields`, and every API
  write refuses them. Notes, tags, the contributor and declining stay open.
- **Specific contributions** fund one expense (`funded_transaction`) and belong
  to that expense's detail, not to the common fund.
- **Compensations** are outflows that are not expenses and carry
  `household_adjustment` (money returned to a member for purchases, errands or
  an agreed adjustment). They move the balance but never count in what a member
  owes the common fund.
- `Account::Household::Report` divides a period: expenses by weight (or the
  movement's own members), contributions, compensations, withdrawals and
  pending inflows.

## Common fund status

There is no agreed monthly amount (months vary; `household_members.monthly_contribution`
is ignored by the model and no longer exposed). The report's
`common_fund_status` compares each member's common contributions of the
period with what matches the member who put in most, by weight
(`common_fund_shortfalls`); `ahead` is how far that member leads the next one
(`common_fund_leads`).

The household page uses the global position: `get_household_overview`
returns `lifetime` members (from `Dashboard#lifetime_report`, since the
account's first movement) with `contributed_common`, `shortfall` and `ahead`.
If one member has put in 10.200 and the others 10.000, the others are missing
200 and the first is 200 ahead. `contribution_months`
(`Dashboard#contribution_months`) charts each member's common contributions
per month in the account currency, for the twelve months up to the selected
month or since the first contribution.

## Net worth and reports

- A member's net worth counts only their share of a household account
  (`Account::Household.finance_shares_for`): `BalanceSheet::AccountTotals`,
  the net worth series (`Balance::ChartSeriesBuilder` `account_weights`) and
  `finance_share` in `/api/v1/accounts`. The household page's wealth counts the
  household accounts in full; its chart shows only the net value, from
  `history_start_date` of `get_household_overview` (default one year ago, never
  before the first recorded balance, so «Todo» sends an early date).
- Personal reports leave out the household accounts the user belongs to
  (`Account.excluding_households_of`): other members' contributions are never
  the user's income, and the user's contributions are transfers between their
  own finances. `get_activity_report` returns `household_share` (the user's
  share of household expenses) and adds it to expenses only with
  `include_household_share` (Relay web never does: personal expenses and
  savings stay personal). `get_transactions_breakdown` returns
  `household_expenses` (`Reports::HouseholdExpenses`): the user's share of the
  household expenses by category, shown apart as «Gastos del hogar».

## Who is behind a movement

In a household account, `counterparty_owner` in `/api/v1/transactions`
(`Transaction#counterparty_member_for`) is the contributor of a recorded
contribution, or else the owner of the other side of a transfer, even when it
is the caller, so clients show each member's photo (`avatar_key`, served by
`/api/v1/users/:id/avatar?v=`) or initials. Elsewhere it stays another member's
side of a transfer and is null for the caller's own. `get_household` members
carry `initials` and `avatar_key` for the same avatars.

## Android

The Android app (`android/`) reads and writes households through the same
actions as Relay web: the Hogar tab (`get_household_overview`,
`get_household_report`, contributions and candidates), the transaction editor's
«Aportación al hogar», «Ajuste del hogar» and «Reparto del hogar»
(`get_transaction`, `record_household_contribution`,
`delete_household_contribution`, `update_transaction`,
`set_transaction_household_split`) and «Gastos del hogar» in its report
(`get_transactions_breakdown`). Account totals use `finance_share` and
`excluded_from_net_worth` from `/api/v1/accounts`, as the web sidebar. Both
clients follow `editable_fields`, `deletable` and `locked_by` and never offer
household options on the mortgage instalment (a `loan_contract` movement). Keep
both clients aligned when these contracts change.
