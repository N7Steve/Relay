# frozen_string_literal: true

module Api::IntegrationOperations
  def list_bank_connections(args)
    paginate(family.enable_banking_items.ordered.includes(:enable_banking_accounts), args) { |row| bank_json(row) }
  end

  def get_bank_connection(args)
    bank_json(integration_bank(args))
  end

  def list_bank_accounts(args)
    paginate(integration_bank(args).enable_banking_accounts.includes(bank_evidence_source: :account).order(:id), args) do |row|
      source = row.bank_evidence_source
      shared_source = source ? nil : shared_bank_evidence_source(row)
      {
        id: row.id,
        name: row.name,
        iban: row.iban,
        currency: row.currency,
        account_type: row.account_type,
        product: row.product,
        linked: source.present?,
        source_id: source&.id,
        source_name: source&.name,
        account_id: source&.account_id,
        account_name: source&.account&.name,
        shared_source: shared_source && shared_bank_evidence_json(shared_source)
      }
    end
  end

  def link_bank_account(args)
    item = integration_bank(args)
    bank_account = item.enable_banking_accounts.find(args.fetch("bank_account_id"))
    record = account(args.fetch("account_id"), :write)
    source = bank_account.attach_to_account!(record, owner: user)
    item.update!(pending_account_setup: false) if item.pending_account_setup?
    bank_evidence_source_json(source.reload)
  rescue ActiveRecord::RecordInvalid => e
    invalid!(e.message)
  end

  def unlink_bank_account(args)
    item = integration_bank(args)
    bank_account = item.enable_banking_accounts.find(args.fetch("bank_account_id"))
    source_id = bank_account.bank_evidence_source&.id
    bank_account.detach_from_evidence!
    { unlinked: true, bank_account_id: bank_account.id, source_id: source_id, evidence_preserved: true }
  end

  def update_bank_connection(args)
    row = integration_bank(args)
    attrs = args.slice("name", "sync_start_date")
    attrs["sync_start_date"] = nil if args.key?("sync_start_date") && args["sync_start_date"].blank?
    row.update!(attrs)
    bank_json(row)
  end

  def sync_bank(args)
    ExternalAccess.require!(:bank_sync)
    delegated_sync(integration_bank(args), "bank")
  end

  def sync_family(_args)
    delegated_sync(family, "family")
  end

  def recalculate_account(args)
    delegated_sync(account(args.fetch("account_id"), :write), "account")
  end

  def list_syncs(args)
    scope = integration_syncs
    scope = scope.where(syncable_type: "Account", syncable_id: args["account_id"]) if args["account_id"]
    paginate(scope.ordered, args) { |row| sync_json(row) }
  end

  def get_sync(args)
    sync_json(integration_syncs.find(args.fetch("sync_id")))
  end

  def cancel_sync(args)
    row = integration_syncs.find(args.fetch("sync_id"))
    row.syncable.is_a?(Account) ? access.require_account!(row.syncable, :write) : require_process_admin!
    { accepted: row.request_cancel!, sync: sync_json(row.reload) }
  end

  def get_drive_connection(_args)
    row = user.google_drive_connection
    { connected: row&.connected? || false, external_access: ExternalAccess.enabled?(:google_drive), connection: row&.attributes&.slice("id", "email", "status", "connected_at") }
  end

  def disconnect_drive(_args)
    row = user.google_drive_connection
    if row
      begin
        GoogleDrive::Client.revoke(token: row.refresh_token) if ExternalAccess.enabled?(:google_drive)
      rescue GoogleDrive::Client::Error => error
        DebugLogEntry.capture(category: "provider_auth", level: "warn", message: "Drive remote revocation failed: #{error.class}", source: self.class.name,
          family: family, user: user, provider_key: "google_drive")
      end
      row.destroy!
    end
    { disconnected: true }
  end

  def list_drive_schedules(args)
    paginate(user.google_drive_export_schedules.where(family: family).order(:id), args) { |row| drive_schedule_json(row) }
  end

  def get_drive_schedule(args)
    drive_schedule_json(integration_schedule(args))
  end

  def create_drive_schedule(args)
    connection = user.google_drive_connection
    invalid!("Connect Drive in the browser first") unless connection&.connected?
    row = connection.export_schedules.new(drive_schedule_attributes(args).merge(user: user, family: family))
    row.save!
    # Creating a recurring export explicitly establishes its native authorization;
    # immediate execution remains a separate operation.
    drive_schedule_json(row)
  end

  def update_drive_schedule(args)
    row = integration_schedule(args)
    row.assign_attributes(drive_schedule_attributes(args))
    row.next_run_at = row.next_occurrence_after(Time.current) if row.valid?
    row.save!
    drive_schedule_json(row)
  end

  def delete_drive_schedule(args)
    integration_schedule(args).destroy!
    { deleted: true }
  end

  def run_drive_export(args)
    ExternalAccess.require!(:google_drive)
    row = integration_schedule(args)
    invalid!("Schedule is not valid") unless row.valid?
    ApiIntegrationJob.perform_later("drive", row, access.delegated_authority)
    { schedule_id: row.id, queued: true }
  end

  def list_drive_runs(args)
    paginate(integration_schedule(args).runs.order(created_at: :desc, id: :asc), args) do |row|
      row.attributes.slice("id", "status", "triggered_by", "started_at", "finished_at", "record_count", "error_code")
    end
  end

  private
    def authorize_integration_arguments!(name, args)
      return unless Mcp::IntegrationCatalog.definitions.any? { |tool| tool[:name] == name }
      require_process_admin! if name.include?("bank") || name == "sync_family"
      integration_schedule(args) if args["schedule_id"]
      integration_bank(args) if args["bank_item_id"]
    end

    def integration_bank(args)
      family.enable_banking_items.active.find(args.fetch("bank_item_id"))
    end

    def integration_schedule(args)
      user.google_drive_export_schedules.where(family: family).find(args.fetch("schedule_id"))
    end

    def bank_json(row)
      latest = row.syncs.ordered.first
      row.attributes.slice("id", "name", "country_code", "aspsp_name", "status", "session_expires_at", "pending_account_setup", "sync_start_date").merge(
        "credentials_configured" => row.credentials_configured?,
        "session_valid" => row.session_valid?,
        "session_expired" => row.session_expired?,
        "needs_authorization" => row.needs_authorization?,
        "linked_account_count" => row.linked_accounts_count,
        "shared_account_count" => row.enable_banking_accounts.count { |account| shared_bank_evidence_source(account) },
        "total_accounts_count" => row.total_accounts_count,
        "last_synced_at" => row.last_synced_at&.iso8601,
        "syncing" => row.syncing?,
        "external_access_enabled" => ExternalAccess.enabled?(:bank_sync),
        "latest_sync" => latest ? {
          "id" => latest.id,
          "status" => latest.status,
          "completed_at" => latest.completed_at&.iso8601,
          "failed" => latest.failed?,
          "error" => latest.failed? ? latest.error : nil,
          "stats" => latest.sync_stats
        } : nil
      )
    end

    def shared_bank_evidence_source(account)
      identity = account.evidence_identity
      return unless identity

      source = bank_evidence_by_identity[identity]
      source if source && source.enable_banking_account.enable_banking_item_id != account.enable_banking_item_id
    end

    def bank_evidence_by_identity
      @bank_evidence_by_identity ||= readable_bank_evidence_sources
        .where.not(enable_banking_account_id: nil)
        .includes(:account, enable_banking_account: :enable_banking_item)
        .filter_map do |source|
          identity = source.enable_banking_account.evidence_identity
          [ identity, source ] if identity && !source.enable_banking_iban_mismatch?
        end
        .group_by(&:first)
        .filter_map { |identity, matches| [ identity, matches.first.last ] if matches.one? }
        .to_h
    end

    def shared_bank_evidence_json(source)
      connection = source.enable_banking_item
      { id: source.id, name: source.name, account_name: source.account&.name,
        bank_account_name: source.enable_banking_account.name,
        bank_item_id: connection.id, connection_name: connection.name.presence || connection.institution_display_name,
        archived: source.archived }
    end

    def delegated_sync(record, type)
      record.with_lock do
        row = record.syncs.pending.where("created_at > ?", Sync::VISIBLE_FOR.ago).where(cancel_requested_at: nil).order(:created_at).first
        unless row
          row = record.syncs.create!
          ApiIntegrationJob.perform_later(type, row, access.delegated_authority)
        end
        sync_json(row)
      end
    end

    def integration_syncs
      scope = Sync.where(syncable_type: "Account", syncable_id: access.accounts.select(:id))
      if access.family_admin? && access.complete_account_visibility?
        scope = scope.or(Sync.where(syncable_type: "Family", syncable_id: family.id)).or(Sync.where(syncable_type: "EnableBankingItem", syncable_id: family.enable_banking_items.select(:id)))
      end
      scope
    end

    def sync_json(row)
      row.attributes.slice("id", "status", "syncable_type", "syncable_id", "created_at", "updated_at", "completed_at", "cancel_requested_at").merge("failed" => row.failed?, "error_details_path" => "/settings/providers")
    end

    def drive_schedule_attributes(args)
      attrs = args.except("idempotency_key", "schedule_id")
      if attrs["filters"]
        filters = attrs["filters"]
        ids = filters.fetch("account_ids")
        invalid!("Unavailable export accounts") unless access.accounts.where(id: ids).count == ids.size
        { "excluded_category_ids" => family.categories, "excluded_tag_ids" => family.personal_tags_for(user) }.each do |key, scope|
          values = filters.fetch(key, [])
          invalid!("Unavailable export filters") unless scope.where(id: values).count == values.size
        end
      end
      attrs
    end

    def drive_schedule_json(row)
      financial_json(row.attributes.slice("id", "name", "filename", "status", "frequency", "run_at", "weekday", "day_of_month", "timezone", "date_range", "fixed_start_date", "rolling_days", "filters", "next_run_at", "last_error_code"))
    end
end
