# Household accounts

A household account is an account shared by several family members (for
example a common account that pays a mortgage). `HouseholdMember` rows decide
who shares it and by what weight; permissions stay in `AccountShare`.

## Money in and out

- **Contributions** (`HouseholdContribution`) point at an inflow of the
  household account. A confirmed transfer from a member's own account is
  recorded automatically as a common contribution ("Aportación al hogar" ticked
  by default). Unticking it (`HouseholdContribution.decline!`,
  `delete_household_contribution`) stores
  `transactions.extra["household_contribution_declined"]`, so the transfer is
  never recorded or suggested again until someone records it by hand.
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

Each member may have an agreed `monthly_contribution`. The report's
`common_fund_status` compares the member's common contributions of the period
with `monthly_contribution × months`; without an agreed amount the target is
what matches the member who put in most (by weight). The household page shows
contributed / pending per member for the selected month.

## Net worth and reports

- A member's net worth counts only their share of a household account
  (`Account::Household.finance_shares_for`): `BalanceSheet::AccountTotals`,
  the net worth series (`Balance::ChartSeriesBuilder` `account_weights`) and
  `finance_share` in `/api/v1/accounts`. The household page's wealth counts the
  household accounts in full.
- Personal reports leave out the household accounts the user belongs to
  (`Account.excluding_households_of`): other members' contributions are never
  the user's income, and the user's contributions are transfers between their
  own finances. `get_activity_report` returns `household_share` (the user's
  share of household expenses) and adds it to expenses with
  `include_household_share`.
