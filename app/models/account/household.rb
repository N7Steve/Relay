# An account shared by several members of the family, such as a common
# mortgage account. Its members and their weights decide how each movement is
# divided; contributions record who funded it. Access permissions are separate.
module Account::Household
  extend ActiveSupport::Concern

  MIN_MEMBERS = 2

  # The part of each household account's balance that belongs to `user` in
  # their own net worth (their weight over the members' total), for the
  # accounts among `account_ids` where they are a member. Other accounts are
  # left out and count in full.
  def self.finance_shares_for(user, account_ids)
    return {} unless user

    rows = HouseholdMember.where(account_id: account_ids).pluck(:account_id, :user_id, :share_weight)
    rows.group_by(&:first).each_with_object({}) do |(account_id, members), shares|
      next if members.size < MIN_MEMBERS
      mine = members.find { |_, user_id, _| user_id == user.id }
      shares[account_id] = Rational(mine.last, members.sum(&:last)) if mine
    end
  end

  def self.expense?(entry)
    return false unless entry.amount.positive? && !entry.excluded?

    movement = entry.transaction
    return false if movement.investment_value_adjustment? || movement.loan_interest?

    transfer = movement.paired_transfer
    return transfer.confirmed? && transfer.to_account&.loan? if transfer

    movement.loan_payment? || !movement.transfer?
  end

  included do
    has_many :household_members, -> { order(:created_at, :id) }, dependent: :destroy, inverse_of: :account
    has_many :household_contributions, dependent: :destroy, inverse_of: :account

    scope :households, -> { where(id: HouseholdMember.group(:account_id).having("COUNT(*) >= ?", MIN_MEMBERS).select(:account_id)) }
    # Leaves out the household accounts `user` belongs to: their movements are
    # the household's (contributions from other members are not the user's
    # income), reported apart with the user's share.
    scope :excluding_households_of, ->(user) {
      where.not(id: Account.households.where(id: HouseholdMember.where(user_id: user.id).select(:account_id)).select(:id))
    }
  end

  def household?
    household_members.size >= MIN_MEMBERS
  end

  def household_member?(user)
    user.present? && household_members.any? { |member| member.user_id == user.id }
  end

  def household_weights
    household_members.to_h { |member| [ member.user_id, member.share_weight ] }
  end

  # The member's part of this account in their own net worth (1 when the
  # account is not a household or they are not a member).
  def finance_share_for(user)
    Account::Household.finance_shares_for(user, [ id ]).fetch(id, 1)
  end

  # Replaces the members in one step; an empty list turns the account back
  # into an ordinary one. Existing contributions must still have a member.
  def replace_household_members!(rows)
    with_lock do
      rows = rows.map { |row| row.to_h.symbolize_keys }
      user_ids = rows.map { |row| row.fetch(:user_id) }
      raise ArgumentError, "Members must be unique" if user_ids.uniq.size != user_ids.size
      raise ArgumentError, "A household needs at least #{MIN_MEMBERS} members" if rows.any? && rows.size < MIN_MEMBERS

      removed_ids = household_members.where.not(user_id: user_ids).pluck(:user_id)
      if household_contributions.where.not(contributor_id: user_ids).exists?
        raise ArgumentError, "Contributors must remain household members"
      end
      if removed_ids.any? && transactions.where("household_user_ids && ARRAY[?]::uuid[]", removed_ids).exists?
        raise ArgumentError, "Members assigned to movements must remain household members"
      end

      household_members.where(user_id: removed_ids).destroy_all
      rows.each do |row|
        member = household_members.find_or_initialize_by(user_id: row[:user_id])
        attributes = { share_weight: row[:share_weight] || 1 }
        attributes[:monthly_contribution] = row[:monthly_contribution].presence if row.key?(:monthly_contribution)
        member.update!(attributes)
      end
      household_members.reset
    end
  end

  def household_report(period:)
    Account::Household::Report.new(self, period: period)
  end
end
