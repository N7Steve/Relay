# A person who shares a household account and the weight of their part in its
# movements. Membership only describes how costs are divided; reading and
# writing the account still follow its ownership and sharing permissions.
class HouseholdMember < ApplicationRecord
  MAX_WEIGHT = 100

  belongs_to :account
  belongs_to :user

  validates :user_id, uniqueness: { scope: :account_id }
  validates :share_weight, numericality: { only_integer: true, greater_than: 0, less_than_or_equal_to: MAX_WEIGHT }
  # What the member agreed to put into the common fund each month (optional).
  validates :monthly_contribution, numericality: { greater_than_or_equal_to: 0, less_than: 10**15 }, allow_nil: true
  validate :user_reaches_account

  private
    def user_reaches_account
      return unless account && user
      reaches = user.family_id == account.family_id &&
        (account.owner_id == user.id || account.account_shares.exists?(user_id: user.id))
      errors.add(:user, :invalid) unless reaches
    end
end
