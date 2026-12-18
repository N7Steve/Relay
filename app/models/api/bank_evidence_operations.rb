# frozen_string_literal: true

# Bank evidence through the shared API/MCP adapter. A source linked to an
# account follows that account's permissions (read to consult, write to manage
# and feed it); an unlinked source belongs to its owner, or to the family
# administrators once its owner is gone. Nothing here reads or writes entries.
module Api::BankEvidenceOperations
  def list_bank_evidence_sources(args)
    scope = readable_bank_evidence_sources
    scope = scope.where(account_id: args["account_id"]) if args["account_id"]
    scope = scope.active unless args["include_archived"]
    result = paginate(scope.alphabetically.includes(:account, enable_banking_account: :enable_banking_item), args) { |record| record }
    stats = BankEvidence::Source.record_stats(result[:data].map(&:id))
    result.merge(data: result[:data].map { |record| bank_evidence_source_json(record, stats[record.id]) })
  end

  def get_bank_evidence_source(args)
    record = bank_evidence_source(args.fetch("source_id"))
    balance = record.latest_balance_observation
    bank_evidence_source_json(record).merge(
      batches_count: record.batches.count,
      latest_balance: balance&.merge(amount: bank_evidence_decimal(balance[:amount]), date: balance[:date]&.iso8601)
    )
  end

  def search_bank_evidence(args)
    scope = BankEvidence::Record.where(source_id: bank_evidence_search_source_ids(args))
    scope = scope.where(family_id: family.id) unless args["source_id"] || args["account_id"]
    scope = scope.where(batch_id: args["batch_id"]) if args["batch_id"]
    scope = scope.where("bank_evidence_records.booked_on >= ?", date(args["start_date"])) if args["start_date"]
    scope = scope.where("bank_evidence_records.booked_on <= ?", date(args["end_date"])) if args["end_date"]
    scope = scope.where("bank_evidence_records.amount >= ?", decimal(args["min_amount"])) if args["min_amount"]
    scope = scope.where("bank_evidence_records.amount <= ?", decimal(args["max_amount"])) if args["max_amount"]
    scope = scope.where(direction: args["direction"]) if args["direction"]
    scope = scope.where(currency: args["currency"]) if args["currency"]
    scope = scope.matching(args["search"].strip) if args["search"].present?
    scope = args["order"] == "asc" ? scope.chronological : scope.reverse_chronological
    columns = BankEvidence::Record.column_names - [ "raw_payload" ]
    paginate(scope.includes(:source), args, columns: columns) { |record| bank_evidence_record_json(record) }
  end

  def get_bank_evidence_record(args)
    id = args.fetch("record_id")
    raise ActiveRecord::RecordNotFound unless UuidFormat.valid?(id)
    record = BankEvidence::Record.where(source_id: readable_bank_evidence_sources.select(:id)).includes(:source, batch: :submitted_by).find(id)
    bank_evidence_record_json(record).merge(raw: record.raw, integrity: { content_digest_verified: record.intact? },
      batch: bank_evidence_batch_json(record.batch))
  end

  def list_bank_evidence_batches(args)
    record = bank_evidence_source(args.fetch("source_id"))
    paginate(record.batches.newest_first.includes(:submitted_by), args) { |batch| bank_evidence_batch_json(batch) }
  end

  def create_bank_evidence_source(args)
    linked = account(args["account_id"], :write) if args["account_id"]
    record = family.bank_evidence_sources.new(args.slice("name", "institution_name", "account_identifier").merge(owner: user, account: linked))
    record.currency = args["currency"] || linked&.currency || family.currency
    invalid!(record.errors.full_messages.to_sentence) unless record.save
    bank_evidence_source_json(record)
  end

  def update_bank_evidence_source(args)
    record = bank_evidence_source(args.fetch("source_id"), :manage)
    record.assign_attributes(args.slice("name", "institution_name", "account_identifier", "archived"))
    record.account = args["account_id"] && account(args["account_id"], :write) if args.key?("account_id")
    invalid!(record.errors.full_messages.to_sentence) unless record.save
    bank_evidence_source_json(record)
  end

  def delete_bank_evidence_source(args)
    record = bank_evidence_source(args.fetch("source_id"), :manage)
    records = record.records.count
    record.destroy!
    { deleted: true, source_id: record.id, records_deleted: records, ledger_changed: false }
  end

  def ingest_bank_evidence(args)
    record = bank_evidence_source(args.fetch("source_id"), :manage)
    batch = record.ingest!(args.fetch("items"),
      submitted_by: user, channel: access.channel, credential_label: access.provenance_label, origin: args["origin"],
      period_start: args["period_start"] && date(args["period_start"]), period_end: args["period_end"] && date(args["period_end"]),
      balance_amount: args["balance_amount"] && decimal(args["balance_amount"]), balance_date: args["balance_date"] && date(args["balance_date"]))
    bank_evidence_batch_json(batch)
  end

  def sync_bank_evidence_source(args)
    record = bank_evidence_source(args.fetch("source_id"), :manage)
    require_process_admin!
    ExternalAccess.require!(:bank_sync)
    invalid!("The bank evidence source is archived and cannot be synced") if record.archived?
    eba = record.enable_banking_account
    invalid!("This bank evidence source is not connected to Enable Banking") unless eba
    item = eba.enable_banking_item
    invalid!("Enable Banking consent has expired; re-authorize in the browser first") unless item.session_valid?
    delegated_sync(item, "bank")
  end

  private
    def bank_evidence_search_source_ids(args)
      if args["source_id"]
        source = bank_evidence_source(args["source_id"])
        return [] if args["account_id"] && !source.account_id&.casecmp?(args["account_id"])

        return source.id
      end

      sources = readable_bank_evidence_sources
      sources = sources.where(account_id: args["account_id"]) if args["account_id"]
      sources.select(:id)
    end

    def readable_bank_evidence_sources
      sources = family.bank_evidence_sources
      return sources.none unless access.readable?

      unlinked = sources.where(account_id: nil)
      unlinked = user.admin? ? unlinked.where(owner_id: [ user.id, nil ]) : unlinked.where(owner_id: user.id)
      sources.where(account_id: access.accounts.select(:id)).or(unlinked)
    end

    def bank_evidence_source(id, permission = :read)
      raise ActiveRecord::RecordNotFound unless UuidFormat.valid?(id)
      record = readable_bank_evidence_sources.find(id)
      if permission == :manage && !bank_evidence_manageable?(record)
        raise Api::Access::Forbidden, "Managing this bank evidence source requires write access to its account, or owning it"
      end
      record
    end

    def bank_evidence_manageable?(record)
      return false unless access.writable?
      return access.allowed?(record.account, :write) if record.account

      record.owner_id == user.id || (record.owner_id.nil? && user.admin?)
    end

    def bank_evidence_decimal(value)
      value&.to_d&.to_s("F")
    end

    def bank_evidence_source_json(record, stats = :load)
      stats = BankEvidence::Source.record_stats([ record.id ])[record.id] if stats == :load
      { id: record.id, name: record.name, institution_name: record.institution_name, account_identifier: record.account_identifier,
        currency: record.currency, archived: record.archived, account_id: record.account_id, account_name: record.account&.name,
        owner_id: record.owner_id, last_ingested_at: record.last_ingested_at&.iso8601, created_at: record.created_at.iso8601,
        records_count: stats ? stats[:records] : 0, first_booked_on: stats&.dig(:first_booked_on)&.iso8601,
        last_booked_on: stats&.dig(:last_booked_on)&.iso8601,
        bank_connection: bank_evidence_connection_json(record),
        capabilities: { read: true, manage: bank_evidence_manageable?(record) } }
    end

    def bank_evidence_connection_json(record)
      eba = record.enable_banking_account
      return nil unless eba

      item = eba.enable_banking_item
      latest = item.syncs.ordered.first
      can_manage = access.writable? && access.family_admin? && access.complete_account_visibility?
      {
        bank_item_id: item.id,
        bank_account_id: eba.id,
        bank_account_name: eba.name,
        iban: eba.iban,
        aspsp_name: item.aspsp_name,
        country_code: item.country_code,
        status: item.status,
        session_valid: item.session_valid?,
        session_expired: item.session_expired?,
        needs_authorization: item.needs_authorization?,
        session_expires_at: item.session_expires_at&.iso8601,
        sync_start_date: item.sync_start_date&.iso8601,
        last_synced_at: item.last_synced_at&.iso8601,
        syncing: item.syncing?,
        external_access_enabled: ExternalAccess.enabled?(:bank_sync),
        can_manage_connection: can_manage,
        latest_sync: latest ? {
          id: latest.id,
          status: latest.status,
          created_at: latest.created_at.iso8601,
          completed_at: latest.completed_at&.iso8601,
          failed_at: latest.failed_at&.iso8601,
          failed: latest.failed?,
          error: latest.failed? && can_manage ? latest.error : nil,
          stats: bank_evidence_sync_stats(latest.sync_stats, record.id)
        } : nil
      }
    end

    def bank_evidence_sync_stats(stats, source_id)
      return unless stats.is_a?(Hash)

      account = Array(stats["account_results"]).find { |result| result["source_id"] == source_id }
      stats.slice("outcome", "authorization_required").merge(
        account_result: account&.slice("outcome", "received_count", "inserted_count", "duplicate_count", "balance_available", "http_status", "provider_error"),
        overlapping: Array(stats["overlapping_sync_ids"]).any?
      )
    end

    def bank_evidence_record_json(record)
      { id: record.id, source_id: record.source_id, account_id: record.source.account_id, batch_id: record.batch_id,
        booked_on: record.booked_on.iso8601, value_date: record.value_date&.iso8601,
        amount: bank_evidence_decimal(record.amount), direction: record.direction, ledger_amount: bank_evidence_decimal(record.ledger_amount),
        currency: record.currency, description: record.description, counterparty_name: record.counterparty_name,
        counterparty_account: record.counterparty_account, remittance_information: record.remittance_information,
        bank_reference: record.bank_reference, bank_transaction_code: record.bank_transaction_code,
        merchant_category_code: record.merchant_category_code, balance_after: bank_evidence_decimal(record.balance_after),
        original_amount: bank_evidence_decimal(record.original_amount), original_currency: record.original_currency,
        exchange_rate: bank_evidence_decimal(record.exchange_rate), pending: record.pending, identity_key: record.identity_key,
        content_digest: record.content_digest, recorded_at: record.created_at.iso8601 }
    end

    def bank_evidence_batch_json(batch)
      { id: batch.id, source_id: batch.source_id, channel: batch.channel, credential_label: batch.credential_label, origin: batch.origin,
        submitted_by_id: batch.submitted_by_id, submitted_by_name: batch.submitted_by&.display_name,
        period_start: batch.period_start&.iso8601, period_end: batch.period_end&.iso8601,
        first_booked_on: batch.first_booked_on&.iso8601, last_booked_on: batch.last_booked_on&.iso8601,
        balance_amount: bank_evidence_decimal(batch.balance_amount), balance_date: batch.balance_date&.iso8601,
        received_count: batch.received_count, inserted_count: batch.inserted_count, duplicate_count: batch.duplicate_count,
        differing_count: batch.differing_count, payload_sha256: batch.payload_sha256, created_at: batch.created_at.iso8601 }
    end
end
