# frozen_string_literal: true

module EnableBankingItem::Unlinking
  # Concern that encapsulates unlinking logic for an Enable Banking item.
  # Detaches BankEvidence::Source links (preserving all acquired bank evidence
  # records and batches) and cleans up any legacy AccountProvider links without
  # altering Relay accounts, balances or entries.
  extend ActiveSupport::Concern

  def unlink_all!(dry_run: false)
    results = []

    enable_banking_accounts.includes(:bank_evidence_source).find_each do |eba|
      source = eba.bank_evidence_source
      links = AccountProvider.where(provider_type: "EnableBankingAccount", provider_id: eba.id).to_a
      link_ids = links.map(&:id)
      result = {
        eba_id: eba.id,
        name: eba.name,
        evidence_source_id: source&.id,
        provider_link_ids: link_ids
      }
      results << result

      next if dry_run

      begin
        ActiveRecord::Base.transaction do
          # Detach bank evidence source while preserving all acquired evidence history
          source.update!(enable_banking_account: nil) if source

          # Clean up any legacy AccountProvider links safely
          if link_ids.any?
            Account.where(id: links.map(&:account_id)).update_all(reverse_balance_history: true)
            Holding.where(account_provider_id: link_ids).update_all(account_provider_id: nil)
            links.each(&:destroy!)
          end
        end
      rescue => e
        Rails.logger.warn(
          "EnableBankingItem Unlinker: failed to fully unlink EBA ##{eba.id} (links=#{link_ids.inspect}): #{e.class} - #{e.message}"
        )
        result[:error] = e.message
      end
    end

    results
  end
end
