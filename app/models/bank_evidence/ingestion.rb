require "digest"

# Records one submission of bank lines into a source as a batch.
#
# All items are validated first: a single invalid line refuses the whole
# submission, so a batch is never partially written. Each line gets a
# deterministic identity key from its identity fields plus its occurrence
# among identical lines of the same submission (two equal coffees on the same
# day are two movements). Resending lines already kept, in this or another
# overlapping submission, finds the same keys: they are counted as duplicates
# and never overwritten. Duplicates whose full content differs (for example a
# later export with a value date or balance) are counted as `differing`.
class BankEvidence::Ingestion
  MAX_ITEMS = 500

  def initialize(source, items, submitted_by:, channel:, credential_label: nil, origin: nil,
                 period_start: nil, period_end: nil, balance_amount: nil, balance_date: nil)
    @source = source
    @items = items
    @provenance = { submitted_by: submitted_by, channel: channel, credential_label: credential_label&.to_s&.truncate(120),
      origin: origin.to_s.squish.presence&.truncate(255), period_start: period_start, period_end: period_end,
      balance_amount: balance_amount, balance_date: balance_date }
  end

  def call
    raise BankEvidence::Invalid, "The source is archived and accepts no new evidence" if @source.archived?
    items = validated_items
    @source.transaction do
      @source.lock!
      raise BankEvidence::Invalid, "The source is archived and accepts no new evidence" if @source.archived?

      fresh, differing = classify_items(items)
      dates = items.map(&:booked_on)
      batch = @source.batches.create!(@provenance.merge(
        family_id: @source.family_id, received_count: items.size, inserted_count: fresh.size,
        duplicate_count: items.size - fresh.size, differing_count: differing,
        first_booked_on: dates.min, last_booked_on: dates.max,
        payload_sha256: Digest::SHA256.hexdigest(items.map(&:canonical).to_json)))
      if fresh.any?
        BankEvidence::Record.insert_all!(fresh.map do |item, key|
          item.record_attributes.merge("family_id" => @source.family_id, "source_id" => @source.id, "batch_id" => batch.id,
            "identity_key" => key, "content_digest" => item.content_digest)
        end)
      end
      @source.update!(last_ingested_at: Time.current)
      batch
    end
  end

  private
    def validated_items
      unless @items.is_a?(Array) && @items.size.between?(1, MAX_ITEMS)
        raise BankEvidence::Invalid, "items must contain between 1 and #{MAX_ITEMS} movements"
      end
      items = @items.each_with_index.map { |input, index| BankEvidence::Item.new(input, default_currency: @source.currency, index: index) }
      errors = items.flat_map(&:errors)
      errors.concat(provenance_errors(items)) if errors.empty?
      raise BankEvidence::Invalid.new("The submission was refused; nothing was recorded", errors: errors) if errors.any?
      items
    end

    def provenance_errors(items)
      errors = []
      start_on, end_on = @provenance.values_at(:period_start, :period_end)
      errors << "period_start must not be after period_end" if start_on && end_on && start_on > end_on
      outside = items.each_index.select do |index|
        date = items[index].booked_on
        (start_on && date < start_on) || (end_on && date > end_on)
      end
      errors << "items #{outside.first(10).join(', ')} are booked outside the declared period" if outside.any?
      # Only the bank sync can replace pending lines later, so only it may send them.
      if @provenance[:channel] != "system" && items.any?(&:pending?)
        errors << "pending movements are accepted only from the bank synchronization"
      end
      amount, date = @provenance.values_at(:balance_amount, :balance_date)
      errors << "balance_amount and balance_date go together" if amount.nil? != date.nil?
      errors
    end

    def classify_items(items)
      groups = items.group_by(&:identity_base)
      keys = groups.transform_values { |group| group.each_index.map { |index| group.first.identity_key(index + 1) } }
      stored = @source.records.where(identity_key: keys.values.flatten).pluck(:identity_key).to_set
      # Look beyond the candidate slots. A partial overlap may contain only
      # the second of two previously stored variants with the same identity.
      exact_counts = Hash.new(0).merge(@source.records.where(content_digest: items.map(&:content_digest).uniq).group(:content_digest).count)

      fresh = []
      differing = 0
      groups.each do |base, group|
        available = keys.fetch(base).reject { |key| stored.include?(key) }
        unmatched = group.reject do |item|
          digest = item.content_digest
          next false unless exact_counts[digest].positive?

          exact_counts[digest] -= 1
          true
        end
        # Match identical content first. The remaining known occurrences
        # absorb changed content, and only the surplus receives new keys.
        changed_count = unmatched.size - available.size
        differing += changed_count
        fresh.concat(unmatched.drop(changed_count).zip(available))
      end
      [ fresh, differing ]
    end
end
