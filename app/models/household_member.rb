# A person who shares a household account and the weight of their part in its
# movements. Membership only describes how costs are divided; reading and
# writing the account still follow its ownership and sharing permissions.
class HouseholdMember < ApplicationRecord
  MAX_WEIGHT = 100

  # Retired: the common fund compares accumulated contributions instead of an
  # agreed monthly amount. The column stays until a migration drops it.
  self.ignored_columns += [ "monthly_contribution" ]

  belongs_to :account
  belongs_to :user

  validates :user_id, uniqueness: { scope: :account_id }
  validates :share_weight, numericality: { only_integer: true, greater_than: 0, less_than_or_equal_to: MAX_WEIGHT }
  # Someone who lost access or left the family stays a member until removed.
  validate :user_reaches_account, if: -> { new_record? || account_id_changed? || user_id_changed? }

  private
    def user_reaches_account
      return unless account && user
      reaches = user.family_id == account.family_id &&
        (account.owner_id == user.id || account.account_shares.exists?(user_id: user.id))
      errors.add(:user, :invalid) unless reaches
    end
end
