module PersonallyTaggable
  extend ActiveSupport::Concern

  # Tags are personal: on any movement (including those of shared accounts)
  # each member only sees the tags they own. Without an acting user (jobs,
  # system imports, backups) every tag is visible.
  def visible_tags(user = Current.user)
    return tags.to_a unless user

    owns_unassigned = nil
    tags.select do |tag|
      next tag.user_id == user.id if tag.user_id

      # Tags without an owner belong to the family's personal-tag owner.
      owns_unassigned = user.family.personal_tag_owner == user if owns_unassigned.nil?
      owns_unassigned
    end
  end

  def visible_tag_ids(user = Current.user)
    visible_tags(user).map(&:id)
  end

  # As a member, assigning tag_ids replaces only that member's tags: other
  # members' taggings are kept untouched and their tags can't be added.
  # Rules apply the tags chosen by whoever configured them, so they opt out
  # of the ownership check with Current.unrestricted_tagging.
  def tag_ids=(ids)
    actor = Current.user
    return super if actor.nil? || Current.unrestricted_tagging

    personal = actor.family.personal_tags_for(actor)
    selected = Array(ids).reject(&:blank?).map(&:to_s)
    existing_foreign = persisted? ? tags.where.not(id: personal.select(:id)).pluck(:id) : []
    allowed = personal.where(id: selected).pluck(:id) + existing_foreign
    if (selected - allowed.map(&:to_s)).any?
      raise ActiveRecord::RecordNotFound, "Tag is not available to this user"
    end
    super(allowed.uniq)
  end
end
