class EnableBankingItem::Importer
  # Maximum number of pagination requests to prevent infinite loops
  # Enable Banking typically returns ~100 transactions per page, so 100 pages = ~10,000 transactions
  MAX_PAGINATION_PAGES = 100

  # Prefer booked ledger balances for the bank-reported balance observation stored
  # on BankEvidence::Batch. Available balances can include arranged overdraft
  # facilities and are only a last-resort fallback.
  BALANCE_TYPE_PRIORITY = %w[
    CLBD closingBooked
    ITBD interimBooked
    OPBD openingBooked
    PRCD previouslyClosedBooked
    XPCD expected
    CLAV closingAvailable
    ITAV interimAvailable
  ].freeze

  PERIOD_BOUNDARY_TYPES = %w[opbd openingbooked prcd previouslyclosedbooked].freeze

  FRESHNESS_BALANCE_TYPES = %w[xpcd expected clav closingavailable itav interimavailable].freeze

  NETWORK_ERRORS = [
    ::SocketError,
    ::Errno::ECONNREFUSED,
    ::Timeout::Error,
    ::Net::ReadTimeout,
    ::Net::OpenTimeout
  ].freeze

  attr_reader :enable_banking_item, :enable_banking_provider, :window_start_date

  def initialize(enable_banking_item, enable_banking_provider:, window_start_date: nil)
    @enable_banking_item = enable_banking_item
    @enable_banking_provider = enable_banking_provider
    @window_start_date = window_start_date
  end

  def import
    unless enable_banking_item.session_valid?
      enable_banking_item.update!(status: :requires_update)
      return empty_result(success: false, error: I18n.t("enable_banking_items.errors.session_invalid"))
    end

    session_data = fetch_session_data
    unless session_data
      error_msg = @session_error || I18n.t("enable_banking_items.errors.unexpected")
      return empty_result(success: false, error: error_msg)
    end

    # Store raw session payload
    begin
      enable_banking_item.upsert_enable_banking_snapshot!(session_data)
    rescue => e
      Rails.logger.error "EnableBankingItem::Importer - Failed to store session snapshot: #{e.message}"
    end

    sync_uids_from_accounts_data(session_data[:accounts])

    accounts_updated = 0
    accounts_failed = 0

    if session_data[:accounts].present?
      existing_uids = enable_banking_item.enable_banking_accounts
                                         .joins(:bank_evidence_source)
                                         .pluck(:uid)
                                         .map(&:to_s)

      session_data[:accounts].each do |account_data|
        uid = if account_data.is_a?(String)
          account_data
        elsif account_data.is_a?(Hash)
          (account_data[:identification_hash] || account_data[:uid] || account_data["identification_hash"] || account_data["uid"])&.to_s
        end

        next unless uid.present? && existing_uids.include?(uid)

        begin
          if account_data.is_a?(Hash) && import_account(account_data)
            accounts_updated += 1
          end
        rescue => e
          accounts_failed += 1
          @sync_error = promote_session_invalid(@sync_error, handle_sync_error(e))
          Rails.logger.error "EnableBankingItem::Importer - Failed to update account #{uid}: #{e.message}"
        end
      end
    end

    received_count = 0
    inserted_count = 0
    duplicate_count = 0
    differing_count = 0
    batches_created = 0
    transactions_failed = 0
    balances_failed = 0

    linked_accounts = enable_banking_item.enable_banking_accounts
      .joins(:bank_evidence_source)
      .where(bank_evidence_sources: { archived: false })
      .includes(:bank_evidence_source)

    linked_accounts.each do |enable_banking_account|
      source = enable_banking_account.bank_evidence_source
      begin
        balance_info = fetch_balance_observation(enable_banking_account)
        balances_failed += 1 unless balance_info

        result = fetch_and_ingest_evidence(enable_banking_account, source, balance_info: balance_info)
        if result[:success]
          received_count += result[:received_count]
          inserted_count += result[:inserted_count]
          duplicate_count += result[:duplicate_count]
          differing_count += result[:differing_count]
          batches_created += result[:batches_created]
        else
          transactions_failed += 1
          @sync_error = promote_session_invalid(@sync_error, result[:error])
        end
      rescue => e
        transactions_failed += 1
        @sync_error = promote_session_invalid(@sync_error, handle_sync_error(e))
        Rails.logger.error "EnableBankingItem::Importer - Failed to process account #{enable_banking_account.uid}: #{e.message}"
      end
    end

    result = {
      success: accounts_failed == 0 && transactions_failed == 0,
      accounts_updated: accounts_updated,
      accounts_failed: accounts_failed,
      transactions_imported: inserted_count,
      received_count: received_count,
      inserted_count: inserted_count,
      duplicate_count: duplicate_count,
      differing_count: differing_count,
      batches_created: batches_created,
      transactions_failed: transactions_failed,
      balances_failed: balances_failed
    }

    result[:error] = @sync_error || I18n.t("enable_banking_items.errors.unexpected") unless result[:success]
    result
  end

  private
    def empty_result(success:, error: nil)
      result = {
        success: success,
        accounts_updated: 0,
        accounts_failed: 0,
        transactions_imported: 0,
        received_count: 0,
        inserted_count: 0,
        duplicate_count: 0,
        differing_count: 0,
        batches_created: 0,
        transactions_failed: 0,
        balances_failed: 0
      }
      result[:error] = error if error.present?
      result
    end

    def handle_sync_error(exception, session_level: false)
      exceptions = [ exception.cause, exception ].compact

      provider_error = exceptions.find { |ex| ex.is_a?(Provider::EnableBanking::EnableBankingError) }

      if session_level && provider_error && [ :unauthorized, :not_found ].include?(provider_error.error_type)
        enable_banking_item.update!(status: :requires_update)
        return I18n.t("enable_banking_items.errors.session_invalid")
      end

      is_network_error = exceptions.any? do |ex|
        NETWORK_ERRORS.any? { |err| ex.is_a?(err) } ||
          (ex.is_a?(Provider::EnableBanking::EnableBankingError) && [ :request_failed, :timeout ].include?(ex.error_type))
      end

      if is_network_error
        I18n.t("enable_banking_items.errors.network_unreachable")
      elsif provider_error
        I18n.t("enable_banking_items.errors.api_error")
      else
        I18n.t("enable_banking_items.errors.unexpected")
      end
    end

    def fetch_session_data
      session_data = enable_banking_provider.get_session(session_id: enable_banking_item.session_id)
      enable_banking_item.reconcile_session_expiry!(session_data)
      session_data
    rescue Provider::EnableBanking::EnableBankingError => e
      Rails.logger.error "EnableBankingItem::Importer - Enable Banking API error: #{e.message}"
      @session_error = handle_sync_error(e, session_level: true)
      nil
    rescue => e
      Rails.logger.error "EnableBankingItem::Importer - Unexpected error fetching session: #{e.class} - #{e.message}"
      @session_error = handle_sync_error(e, session_level: true)
      nil
    end

    def import_account(account_data)
      uid = account_data[:identification_hash] || account_data[:uid]

      enable_banking_account = find_enable_banking_account_by_hash(uid)
      return unless enable_banking_account

      enable_banking_account.upsert_enable_banking_snapshot!(account_data)
      enable_banking_account.save!
    end

    # Best-effort bank-reported balance for BankEvidence::Batch provenance only.
    # Never writes to Relay Account balances or valuations.
    def fetch_balance_observation(enable_banking_account)
      balance_data = enable_banking_provider.get_account_balances(
        account_id: enable_banking_account.api_account_id,
        psu_headers: enable_banking_item.build_psu_headers
      ).with_indifferent_access

      balances = Array(balance_data[:balances]).map { |balance| balance.with_indifferent_access }

      if balances.empty?
        mark_balance_unavailable(enable_banking_account)
        return nil
      end

      balance = select_current_balance(balances)
      unless balance.present?
        mark_balance_unavailable(enable_banking_account)
        return nil
      end

      amount = balance.dig(:balance_amount, :amount) || balance[:amount]
      currency = balance.dig(:balance_amount, :currency) || balance[:currency]

      unless amount.present?
        mark_balance_unavailable(enable_banking_account)
        return nil
      end

      indicator = balance[:credit_debit_indicator].to_s.upcase
      parsed_amount = amount.to_d
      parsed_amount = -parsed_amount if indicator == "DBIT"

      enable_banking_account.update!(
        current_balance: parsed_amount,
        currency: currency.presence || enable_banking_account.currency
      )

      {
        amount: parsed_amount,
        date: parse_reference_date(balance[:reference_date]) || Date.current
      }
    rescue Provider::EnableBanking::EnableBankingError => e
      @sync_error = promote_session_invalid(@sync_error, handle_sync_error(e))
      Rails.logger.error "EnableBankingItem::Importer - Error fetching balance for account #{enable_banking_account.uid}: #{e.message}"
      capture_balance_sync_error(enable_banking_account, e)
      mark_balance_unavailable(enable_banking_account)
      nil
    rescue => e
      @sync_error = promote_session_invalid(@sync_error, handle_sync_error(e))
      Rails.logger.error "EnableBankingItem::Importer - Unexpected error fetching balance for account #{enable_banking_account.uid}: #{e.class} - #{e.message}"
      capture_balance_sync_error(enable_banking_account, e)
      mark_balance_unavailable(enable_banking_account)
      nil
    end

    def select_current_balance(balances)
      by_type = balances.index_by { |balance| normalize_balance_type(balance[:balance_type]) }

      BALANCE_TYPE_PRIORITY.each do |type|
        normalized_type = normalize_balance_type(type)
        balance = by_type[normalized_type]
        next unless balance.present?

        if PERIOD_BOUNDARY_TYPES.include?(normalized_type)
          fresher = fresher_balance(balance, balances)
          return fresher if fresher
        end

        return balance
      end

      balances.first
    end

    def fresher_balance(period_boundary_balance, balances)
      reference_date = parse_reference_date(period_boundary_balance[:reference_date])
      return nil unless reference_date

      balances
        .select { |balance| FRESHNESS_BALANCE_TYPES.include?(normalize_balance_type(balance[:balance_type])) }
        .filter_map { |balance| [ balance, parse_reference_date(balance[:reference_date]) ] }
        .select { |_, date| date && date > reference_date }
        .max_by { |_, date| date }
        &.first
    end

    def parse_reference_date(value)
      return nil if value.blank?
      Date.parse(value.to_s)
    rescue ArgumentError, TypeError
      nil
    end

    def normalize_balance_type(type)
      type.to_s.delete("_-").downcase
    end

    def mark_balance_unavailable(enable_banking_account)
      unless enable_banking_account.persisted?
        enable_banking_account.current_balance = nil
        return
      end

      enable_banking_account.update_columns(
        current_balance: nil,
        updated_at: Time.current
      )
    end

    def capture_balance_sync_error(enable_banking_account, error)
      metadata = {
        enable_banking_item_id: enable_banking_item.id,
        enable_banking_account_id: enable_banking_account.id,
        uid: enable_banking_account.uid,
        api_account_id: enable_banking_account.api_account_id,
        previous_current_balance: enable_banking_account.current_balance,
        error_class: error.class.name,
        error_message: sanitized_error_message(error)
      }

      if error.is_a?(Provider::EnableBanking::EnableBankingError)
        metadata[:error_type] = error.error_type.to_s
        metadata[:provider_error] = sanitized_provider_error(error)
      end

      DebugLogEntry.capture(
        category: "provider_sync_error",
        level: "warn",
        message: "Failed to fetch Enable Banking balance observation; continuing bank evidence sync",
        source: self.class.name,
        provider_key: "enable_banking",
        family: enable_banking_item.family,
        metadata: metadata
      )
    end

    def capture_pagination_truncation_debug_log(enable_banking_account, transaction_status:, pages_kept:, transactions_kept:, error:)
      DebugLogEntry.capture(
        category: "provider_sync_error",
        level: "error",
        message: "Enable Banking transaction pagination truncated by a validation error mid-fetch; kept partial results instead of failing the sync",
        source: self.class.name,
        provider_key: "enable_banking",
        family: enable_banking_item.family,
        metadata: {
          enable_banking_item_id: enable_banking_item.id,
          enable_banking_account_id: enable_banking_account.id,
          uid: enable_banking_account.uid,
          transaction_status: transaction_status,
          pages_kept: pages_kept,
          transactions_kept: transactions_kept,
          error_type: error.error_type.to_s,
          provider_error: sanitized_provider_error(error)
        }
      )
    end

    def capture_evidence_ingestion_error(enable_banking_account, source, error)
      DebugLogEntry.capture(
        category: "provider_sync_error",
        level: "error",
        message: "Enable Banking bank evidence ingestion rejected payload: #{error.message}",
        source: self.class.name,
        provider_key: "enable_banking",
        family: enable_banking_item.family,
        metadata: {
          enable_banking_item_id: enable_banking_item.id,
          enable_banking_account_id: enable_banking_account.id,
          bank_evidence_source_id: source.id,
          errors: error.respond_to?(:errors) ? error.errors.first(10) : []
        }
      )
    end

    def sanitized_error_message(error)
      return error.message unless error.is_a?(Provider::EnableBanking::EnableBankingError)

      provider_error = sanitized_provider_error(error)
      provider_error[:message].presence ||
        provider_error[:error].presence ||
        provider_error[:error_type].presence ||
        error.error_type.to_s
    end

    def sanitized_provider_error(error)
      response_data = error.response_data
      response_data = response_data.with_indifferent_access if response_data.respond_to?(:with_indifferent_access)

      metadata = { error_type: error.error_type.to_s }
      return metadata unless response_data.is_a?(Hash)

      metadata[:code] = response_data[:code] if response_data[:code].present?
      metadata[:error] = response_data[:error] if response_data[:error].present?
      metadata[:message] = response_data[:message] if response_data[:message].present?

      detail = response_data[:detail]
      detail = detail.with_indifferent_access if detail.respond_to?(:with_indifferent_access)

      if detail.is_a?(Hash)
        metadata[:detail_message] = detail[:message] if detail[:message].present?
        metadata[:detail_error_name] = detail[:error_name] if detail[:error_name].present?
      end

      metadata
    end

    def promote_session_invalid(existing, new)
      return new if existing.nil?
      return new if new == I18n.t("enable_banking_items.errors.session_invalid")
      existing
    end

    def fetch_and_ingest_evidence(enable_banking_account, source, balance_info: nil)
      start_date = determine_sync_start_date(source)

      all_transactions = fetch_paginated_transactions(
        enable_banking_account,
        start_date: start_date,
        transaction_status: "BOOK",
        psu_headers: enable_banking_item.build_psu_headers
      )

      # Some banks return authorizations even for a BOOK request.
      all_transactions = all_transactions.reject do |tx|
        tx.with_indifferent_access[:status].to_s.upcase == "PDNG"
      end

      # Post-fetch safety filter: some ASPSPs ignore date_from or return extra transactions
      all_transactions = filter_transactions_by_date(all_transactions, start_date)

      # Translate to canonical BankEvidence::Item contract (preserving raw payload)
      items = all_transactions.filter_map { |tx| BankEvidence::EnableBankingFormat.item(tx) }

      if items.empty?
        return {
          success: true,
          received_count: 0,
          inserted_count: 0,
          duplicate_count: 0,
          differing_count: 0,
          batches_created: 0
        }
      end

      chunks = chunk_items_by_day(items)
      label = "Enable Banking (#{enable_banking_item.aspsp_name.presence || enable_banking_item.name})"
      origin = "enable_banking:#{enable_banking_item.id}"

      received = 0
      inserted = 0
      duplicates = 0
      differing = 0
      batches = 0

      chunks.each_with_index do |chunk, idx|
        last_chunk = idx == chunks.length - 1
        dates = chunk.filter_map { |it| parse_reference_date(it["booked_on"]) }

        batch = source.ingest!(
          chunk,
          submitted_by: nil,
          channel: "system",
          credential_label: label,
          origin: origin,
          period_start: dates.min,
          period_end: dates.max,
          balance_amount: last_chunk ? balance_info&.dig(:amount) : nil,
          balance_date: last_chunk ? balance_info&.dig(:date) : nil
        )

        received += batch.received_count
        inserted += batch.inserted_count
        duplicates += batch.duplicate_count
        differing += batch.differing_count
        batches += 1
      end

      {
        success: true,
        received_count: received,
        inserted_count: inserted,
        duplicate_count: duplicates,
        differing_count: differing,
        batches_created: batches
      }
    rescue BankEvidence::Invalid => e
      Rails.logger.error "EnableBankingItem::Importer - Bank evidence validation error for account #{enable_banking_account.uid}: #{e.message}"
      capture_evidence_ingestion_error(enable_banking_account, source, e)
      { success: false, received_count: 0, inserted_count: 0, duplicate_count: 0, differing_count: 0, batches_created: 0, error: e.message }
    rescue Provider::EnableBanking::EnableBankingError => e
      Rails.logger.error "EnableBankingItem::Importer - Error fetching transactions for account #{enable_banking_account.uid}: #{e.message}"
      { success: false, received_count: 0, inserted_count: 0, duplicate_count: 0, differing_count: 0, batches_created: 0, error: handle_sync_error(e) }
    rescue => e
      Rails.logger.error "EnableBankingItem::Importer - Unexpected error fetching transactions for account #{enable_banking_account.uid}: #{e.class} - #{e.message}"
      { success: false, received_count: 0, inserted_count: 0, duplicate_count: 0, differing_count: 0, batches_created: 0, error: handle_sync_error(e) }
    end

    # Splits items into batches of at most BankEvidence::Ingestion::MAX_ITEMS
    # without ever splitting a single booking day across two batches (so
    # identical same-day movements receive deterministic occurrence keys).
    def chunk_items_by_day(items, max_size: BankEvidence::Ingestion::MAX_ITEMS)
      grouped = items.group_by { |it| it["booked_on"].to_s }
      chunks = []
      current = []

      grouped.keys.sort.each do |day|
        day_items = grouped[day]
        if day_items.size > max_size
          raise BankEvidence::Invalid, "Single booking day #{day} has #{day_items.size} movements, exceeding the #{max_size}-item batch limit"
        end
        if current.size + day_items.size > max_size
          chunks << current
          current = []
        end
        current.concat(day_items)
      end

      chunks << current if current.any?
      chunks
    end

    class PaginationTruncatedError < StandardError; end

    def fetch_paginated_transactions(enable_banking_account, start_date:, transaction_status:, psu_headers: {})
      all_transactions = []
      continuation_key = nil
      previous_continuation_key = nil
      page_count = 0

      loop do
        page_count += 1

        if page_count > MAX_PAGINATION_PAGES
          msg = "EnableBankingItem::Importer - Pagination limit exceeded for account #{enable_banking_account.uid} (status=#{transaction_status}). Stopped after #{MAX_PAGINATION_PAGES} pages."
          raise PaginationTruncatedError, msg
        end

        begin
          transactions_data = enable_banking_provider.get_account_transactions(
            account_id: enable_banking_account.api_account_id,
            date_from: start_date,
            continuation_key: continuation_key,
            transaction_status: transaction_status,
            psu_headers: psu_headers
          )
        rescue Provider::EnableBanking::EnableBankingError => e
          raise if ![ :validation_error, :bad_request ].include?(e.error_type) || page_count == 1 || e.wrong_transactions_period?
          Rails.logger.error "EnableBankingItem::Importer - Validation error mid-pagination for account #{enable_banking_account.uid} (status=#{transaction_status}), keeping #{all_transactions.count} transaction(s) from #{page_count - 1} page(s). #{e.message}"
          capture_pagination_truncation_debug_log(
            enable_banking_account,
            transaction_status: transaction_status,
            pages_kept: page_count - 1,
            transactions_kept: all_transactions.count,
            error: e
          )
          break
        end

        transactions = transactions_data[:transactions] || []
        all_transactions.concat(transactions)

        previous_continuation_key = continuation_key
        continuation_key = transactions_data[:continuation_key]

        if continuation_key.present? && continuation_key == previous_continuation_key
          msg = "EnableBankingItem::Importer - Repeated continuation_key detected for account #{enable_banking_account.uid} (status=#{transaction_status}). Breaking after #{page_count} pages."
          raise PaginationTruncatedError, msg
        end

        break if continuation_key.blank?
      end

      all_transactions
    rescue PaginationTruncatedError => e
      Rails.logger.warn(e.message)
      all_transactions
    end

    def filter_transactions_by_date(transactions, start_date)
      return transactions unless start_date

      transactions.reject do |tx|
        tx = tx.with_indifferent_access
        date_str = tx[:booking_date] || tx[:value_date] || tx[:transaction_date]
        next false if date_str.blank?

        begin
          Date.parse(date_str.to_s) < start_date
        rescue ArgumentError
          false
        end
      end
    end

    def find_enable_banking_account_by_hash(hash_value)
      return nil if hash_value.blank?

      account = enable_banking_item.enable_banking_accounts.find_by(uid: hash_value.to_s)
      return account if account

      enable_banking_item.enable_banking_accounts
        .where("identification_hashes @> ?", [ hash_value.to_s ].to_json)
        .first
    end

    def sync_uids_from_accounts_data(accounts_data)
      return if accounts_data.blank?

      accounts_data.each do |ad|
        next unless ad.is_a?(Hash)
        ad = ad.with_indifferent_access
        identification_hash = ad[:identification_hash]
        current_uid = ad[:uid]
        next if identification_hash.blank? || current_uid.blank?

        eb_acc = find_enable_banking_account_by_hash(identification_hash)
        next unless eb_acc
        eb_acc.update!(account_id: current_uid) if eb_acc.account_id != current_uid
      end
    end

    def determine_sync_start_date(source)
      return window_start_date if window_start_date.present?

      user_start_date = enable_banking_item.sync_start_date
      first_booked, last_booked = source.records.pick(Arel.sql("MIN(booked_on)"), Arel.sql("MAX(booked_on)"))

      if last_booked.nil?
        # Initial download: configured start date or default 3 months
        user_start_date || 3.months.ago.to_date
      elsif user_start_date.present? && first_booked.present? && user_start_date < first_booked
        # Backfill: user moved sync_start_date earlier than existing coverage
        user_start_date
      else
        # Incremental sync with a 7-day overlap window; deduplication absorbs repeats
        incremental_start = last_booked - 7.days
        user_start_date && incremental_start < user_start_date ? user_start_date : incremental_start
      end
    end
end
