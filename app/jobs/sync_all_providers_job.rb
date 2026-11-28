class SyncAllProvidersJob < ApplicationJob
  queue_as :high_priority
  sidekiq_options lock: :until_executed,
                  lock_args: ->(args) { [ args.first.is_a?(Hash) ? args.first["arguments"]&.first : args.first ] },
                  on_conflict: :log

  def perform(family_id)
    family = Family.find_by(id: family_id)
    return unless family

    family.sync_later
  end
end
