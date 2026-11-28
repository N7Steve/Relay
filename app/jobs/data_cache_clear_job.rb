class DataCacheClearJob < ApplicationJob
  queue_as :low_priority

  # Relay has no external market-data providers (pruning phase 9A), so stored
  # ExchangeRate, Security::Price and Holding rows are canonical local data and
  # must never be wiped. Trigger a transactional family recalculation instead.
  def perform(family)
    family.sync_later
  end
end
