class Loan
  # What a user can pick when changing a loan from outside its own account:
  # the accounts money can come from (a prepayment, the instalment series)
  # and the Agenda series that could be adopted as the instalment. The same
  # lists the classic loan screens offer.
  class WriteOptions
    attr_reader :loan, :user

    def initialize(loan, user:)
      @loan = loan
      @user = user
    end

    # Accounts the user can move money out of, in the loan's currency, other
    # than the loan itself.
    def source_accounts
      account = loan.account
      account.family.accounts.writable_by(user).where.not(id: account.id)
             .where(classification: "asset", currency: account.currency).visible.alphabetically
    end

    # Monthly transfer series into the loan that could be adopted as its
    # instalment (none once it owns one). Only series the user may write: a
    # member with control of a shared loan must not see or take over a
    # partner's series paid from an account they cannot touch.
    def series_candidates
      return ScheduledPayment.none if loan.instalment_series

      loan.instalment_series_candidates.where(id: ScheduledPayment.writable_by(user).select(:id)).includes(:account)
    end

    def default_series_title
      I18n.t("loans.instalment_series.default_title", account: loan.account.name)
    end
  end
end
