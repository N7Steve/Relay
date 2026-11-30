# An account shared by several members of the family, such as a common
# mortgage account. Its members and their weights decide how each movement is
# divided; contributions record who funded it. Access permissions are separate.
module Account::Household
  extend ActiveSupport::Concern

  MIN_MEMBERS = 2

  included do
    has_many :household_members, -> { order(:created_at, :id) }, dependent: :destroy, inverse_of: :account
    has_many :household_contributions, dependent: :destroy, inverse_of: :account

    scope :households, -> { where(id: HouseholdMember.group(:account_id).having("COUNT(*) >= ?", MIN_MEMBERS).select(:account_id)) }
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

  # Replaces the members in one step; an empty list turns the account back
  # into an ordinary one. Existing contributions must still have a member.
  def replace_household_members!(rows)
    transaction do
      rows = rows.map { |row| row.to_h.symbolize_keys }
      user_ids = rows.map { |row| row.fetch(:user_id) }
      raise ArgumentError, "Members must be unique" if user_ids.uniq.size != user_ids.size
      raise ArgumentError, "A household needs at least #{MIN_MEMBERS} members" if rows.any? && rows.size < MIN_MEMBERS

      household_members.where.not(user_id: user_ids).destroy_all
      rows.each do |row|
        member = household_members.find_or_initialize_by(user_id: row[:user_id])
        member.update!(share_weight: row[:share_weight] || 1)
      end
      household_members.reset
      if household_contributions.where.not(contributor_id: user_ids).exists?
        raise ArgumentError, "Contributors must remain household members"
      end
    end
  end

  def household_report(period:)
    Account::Household::Report.new(self, period: period)
  end
end
