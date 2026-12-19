# Semantic knowledge: how to interpret, classify and curate one user's
# movements, written as plain text so it stays understandable without any bank
# connection. Every entry belongs to its user: only they, and agents acting as
# them, read or change it. A global entry applies to all of that user's
# accounts, never to other users of the family or the installation. Agents read it before preparing a sync and propose additions
# after reviewing the user's corrections. General operating rules live in the
# MCP instructions, not here.
#
# A validated entry is a convention the user confirmed; a hypothesis is a
# pattern still awaiting confirmation and must not be applied as a rule.
class KnowledgeEntry < ApplicationRecord
  STATUSES = %w[validated hypothesis].freeze
  TOPICS = %w[identification classification grouping refunds transfers balances other].freeze
  CHANNELS = %w[web api mcp system].freeze
  MAX_CONCEPTS = 20

  belongs_to :family
  belongs_to :user
  belongs_to :account, optional: true

  normalizes :title, with: ->(value) { value.to_s.squish }
  normalizes :body, :examples, with: ->(value) { value.to_s.strip.presence }
  normalizes :concepts, with: ->(values) { Array(values).map { |value| value.to_s.squish }.reject(&:blank?).uniq(&:downcase) }

  validates :title, presence: true, length: { maximum: 120 }
  validates :body, presence: true, length: { maximum: 4000 }
  validates :examples, length: { maximum: 4000 }
  validates :status, inclusion: { in: STATUSES }
  validates :topic, inclusion: { in: TOPICS }
  validates :last_channel, inclusion: { in: CHANNELS }
  validate :concepts_are_bounded
  validate :account_belongs_to_family, if: :account_id_changed?
  validate :user_belongs_to_family, if: :user_id_changed?

  before_save :stamp_validation

  scope :global, -> { where(account_id: nil) }
  scope :validated, -> { where(status: "validated") }
  scope :hypotheses, -> { where(status: "hypothesis") }
  scope :ordered, -> { order(Arel.sql("account_id IS NOT NULL"), :topic, Arel.sql("LOWER(title)"), :id) }

  # Entries whose title, body, examples or concepts contain the text.
  scope :matching, ->(text) {
    pattern = "%#{sanitize_sql_like(text)}%"
    where("knowledge_entries.title ILIKE :pattern OR knowledge_entries.body ILIKE :pattern OR knowledge_entries.examples ILIKE :pattern " \
      "OR EXISTS (SELECT 1 FROM unnest(knowledge_entries.concepts) AS concept WHERE concept ILIKE :pattern)", pattern: pattern)
  }

  # Entries with a concept that appears inside any of the texts, such as a bank
  # concept ("LIQ. PROPIA CTA. 12/2026") or a merchant name. Case-insensitive.
  scope :recognizing, ->(texts) {
    texts = Array(texts).map { |text| text.to_s.strip }.reject(&:blank?).first(50)
    return none if texts.empty?

    where("EXISTS (SELECT 1 FROM unnest(knowledge_entries.concepts) AS concept, unnest(ARRAY[:texts]::text[]) AS candidate " \
      "WHERE strpos(lower(candidate), lower(concept)) > 0)", texts: texts)
  }

  # The owner's entries sharing a concept (ignoring case), in any scope: a
  # possible duplicate, contradiction or account-specific refinement to review
  # before adding another.
  def overlapping
    return self.class.none if concepts.empty?

    self.class.where(user_id: user_id, family_id: family_id).where.not(id: id).where("EXISTS (SELECT 1 FROM unnest(knowledge_entries.concepts) AS concept WHERE lower(concept) IN (:concepts))",
      concepts: concepts.map(&:downcase))
  end

  def global?
    account_id.nil?
  end

  def validated?
    status == "validated"
  end

  private
    def stamp_validation
      self.validated_at = validated? ? (validated_at || Time.current) : nil if will_save_change_to_status? || new_record?
    end

    def concepts_are_bounded
      errors.add(:concepts, :too_long, count: MAX_CONCEPTS) if concepts.size > MAX_CONCEPTS
      errors.add(:concepts, :invalid) if concepts.any? { |concept| concept.length > 120 || concept.length < 2 }
    end

    def account_belongs_to_family
      errors.add(:account, :invalid) if account && account.family_id != family_id
    end

    def user_belongs_to_family
      errors.add(:user, :invalid) if user && user.family_id != family_id
    end
end
