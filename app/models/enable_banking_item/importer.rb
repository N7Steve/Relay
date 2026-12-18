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
  TERMINAL_SESSION_STATUSES = %w[CANCELLED CLOSED EXPIRED INVALID REVOKED].freeze

  # Some ASPSPs (e.g. Bankinter) only share transactions older than 90 days
  # shortly after Strong Customer Authentication. Asking for that history later
  # does not just fail: Enable Banking answers 401 EXPIRED_SESSION and closes the
  # whole session, so every scheduled sync would force a new authorization.
  # Outside this window requests stay within the last RECENT_HISTORY_DAYS
  # (89, so an inclusive "today minus N" range never exceeds 90 days).
  EXTENDED_HISTORY_WINDOW = 30.minutes
  RECENT_HISTORY_DAYS = 89

  attr_reader :enable_banking_item, :enable_banking_provider, :window_start_date

  def initialize(enable_banking_item, enable_banking_provider:, window_start_date: nil, sync: nil)
    @enable_banking_item = enable_banking_item
    @enable_banking_provider = enable_banking_provider
    @window_start_date = window_start_date
    @sync = sync
  end

  def import
    @session_id = enable_banking_item.session_id
    @authorization_error = nil
    @session_error = nil
    @sync_error = nil
    @authorization_required = false
    @balance_access_rejected = false
    @session_authorized_at = nil

    unless enable_banking_item.session_valid?
      reason = @session_id.present? ? "expired" : "missing"
      marked = enable_banking_item.mark_session_for_update!(@session_id, local_expiry: true)
      @authorization_required = marked
      capture_sync_issue("Enable Banking session missing or expired before sync", :session, reason: reason, requires_update_written: marked)
      return empty_result(session_failure_message(marked))
    end

    session_data = fetch_session_data
    unless session_data
      error_msg = @session_error || I18n.t("enable_banking_items.errors.unexpected")
      return empty_result(error_msg)
    end
    @session_authorized_at = parse_session_time(session_data[:authorized])

    prepared_accounts = prepare_session_accounts(session_data)
    unless prepared_accounts
      error = session_failure_message(false)
      capture_sync_issue(error, :session)
      return empty_result(error)
    end
    linked_accounts, accounts_updated, accounts_failed = prepared_accounts

    consent_checkpoint = enable_banking_item.updated_at if enable_banking_item.requires_update? && session_data[:status] == "AUTHORIZED"
    received_count = 0
    inserted_count = 0
    duplicate_count = 0
    differing_count = 0
    batches_created = 0
    transactions_failed = 0
    balances_failed = 0
    account_results = []

    authorized_uids = session_data[:accounts]&.map { |account| account.is_a?(Hash) ? account.with_indifferent_access[:uid] : account }&.to_set

    linked_accounts.each do |enable_banking_account|
      source = enable_banking_account.bank_evidence_source
      account_error = if source.enable_banking_iban_mismatch?
        "account_iban_mismatch"
      elsif authorized_uids && !authorized_uids.include?(enable_banking_account.api_account_id)
        "account_not_in_consent"
      end
      if account_error
        transactions_failed += 1
        @sync_error ||= I18n.t("enable_banking_items.errors.#{account_error}")
        capture_sync_issue("Enable Banking account cannot feed this evidence source", :account,
          account: enable_banking_account, reason: account_error)
        account_results << { enable_banking_account_id: enable_banking_account.id, source_id: source.id, outcome: "failed", balance_available: false }
        next
      end

      begin
        balance_info = fetch_balance_observation(enable_banking_account)
        balances_failed += 1 unless balance_info

        result = fetch_and_ingest_evidence(enable_banking_account, source, balance_info: balance_info)
        received_count += result[:received_count]
        inserted_count += result[:inserted_count]
        duplicate_count += result[:duplicate_count]
        differing_count += result[:differing_count]
        batches_created += result[:batches_created]
        account_results << result.except(:success, :error).merge(
          enable_banking_account_id: enable_banking_account.id,
          source_id: source.id,
          outcome: result[:success] ? "completed" : (result[:batches_created].positive? ? "partial" : "failed"),
          balance_available: balance_info.present?
        )
        unless result[:success]
          transactions_failed += 1
          @sync_error ||= result[:error]
        end
      rescue => e
        transactions_failed += 1
        error = handle_sync_error(e)
        @sync_error ||= error
        capture_sync_issue("Enable Banking account sync failed", :account, account: enable_banking_account, error: e)
        account_results << { enable_banking_account_id: enable_banking_account.id, source_id: source&.id, outcome: "failed" }
      end
    end

    result = {
      success: accounts_failed.zero? && transactions_failed.zero? && @authorization_error.nil?,
      accounts_updated: accounts_updated,
      accounts_failed: accounts_failed,
      transactions_imported: inserted_count,
      received_count: received_count,
      inserted_count: inserted_count,
      duplicate_count: duplicate_count,
      differing_count: differing_count,
      batches_created: batches_created,
      transactions_failed: transactions_failed,
      balances_failed: balances_failed,
      authorization_required: @authorization_required,
      account_results: account_results
    }

    result[:error] = @authorization_error || @sync_error || I18n.t("enable_banking_items.errors.unexpected") unless result[:success]
    if consent_checkpoint && result[:success] && account_results.any? && !@balance_access_rejected
      enable_banking_item.confirm_session_access!(@session_id, checked_at: consent_checkpoint)
    end
    result
  end

  private
    def empty_result(error)
      {
        success: false,
        error: error,
        accounts_updated: 0,
        accounts_failed: 0,
        transactions_imported: 0,
        received_count: 0,
        inserted_count: 0,
        duplicate_count: 0,
        differing_count: 0,
        batches_created: 0,
        transactions_failed: 0,
        balances_failed: 0,
        authorization_required: @authorization_required,
        account_results: []
      }
    end

    def handle_sync_error(exception)
      exceptions = [ exception.cause, exception ].compact

      provider_error = exceptions.find { |ex| ex.is_a?(Provider::EnableBanking::EnableBankingError) }

      if provider_error&.invalid_session?
        return reject_session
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

    def session_failure_message(marked)
      marked ? I18n.t("enable_banking_items.errors.session_invalid") : "Enable Banking session changed during sync"
    end

    def reject_session
      @authorization_required = enable_banking_item.mark_session_for_update!(@session_id)
      @authorization_error = session_failure_message(@authorization_required)
    end

    def fetch_session_data
      session_data = enable_banking_provider.get_session(session_id: @session_id)
      if TERMINAL_SESSION_STATUSES.include?(session_data[:status])
        @session_error = reject_session
        capture_sync_issue("Enable Banking no longer authorizes this session", :session, provider_session_status: session_data[:status])
        return
      end
      if enable_banking_item.reconcile_session_expiry!(session_data) == false
        @session_error = session_failure_message(false)
        capture_sync_issue(@session_error, :session)
        return
      end
      session_data
    rescue => e
      @session_error = handle_sync_error(e)
      capture_sync_issue("Enable Banking session lookup failed", :session, error: e)
      nil
    end

    def prepare_session_accounts(session_data)
      enable_banking_item.with_lock do
        next if enable_banking_item.session_id != @session_id

        begin
          enable_banking_item.upsert_enable_banking_snapshot!(session_data)
        rescue => e
          capture_sync_issue("Enable Banking session snapshot could not be saved", :session_snapshot, error: e, level: "warn")
        end

        # Current responses list session-scoped IDs in accounts and their stable hashes in accounts_data.
        full_snapshots = session_data[:accounts_data].nil?
        account_data_list = session_data[:accounts_data] || Array(session_data[:accounts]).grep(Hash)
        accounts_updated = 0
        accounts_failed = 0
        enable_banking_item.match_session_accounts(account_data_list).each do |account_data, account|
          next unless account && account_data[:uid].present?

          if full_snapshots && account.linked_to_evidence?
            account.upsert_enable_banking_snapshot!(account_data)
            accounts_updated += 1
          elsif account.account_id != account_data[:uid]
            account.update!(account_id: account_data[:uid])
            accounts_updated += 1
          end
        rescue => e
          accounts_failed += 1
          @sync_error ||= handle_sync_error(e)
          capture_sync_issue("Enable Banking account snapshot could not be saved", :account_snapshot, error: e)
        end

        linked_accounts = enable_banking_item.enable_banking_accounts
          .joins(:bank_evidence_source)
          .where(bank_evidence_sources: { archived: false })
          .includes(:bank_evidence_source)
          .to_a
        [ linked_accounts, accounts_updated, accounts_failed ]
      end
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
    rescue => e
      if e.is_a?(Provider::EnableBanking::EnableBankingError)
        @balance_access_rejected ||= [ :unauthorized, :access_forbidden, :not_found ].include?(e.error_type)
        handle_sync_error(e) if e.invalid_session?
      end
      capture_sync_issue("Enable Banking balance observation unavailable", :balances, account: enable_banking_account, error: e, level: "warn")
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

    def capture_sync_issue(message, operation, account: nil, error: nil, level: "error", **context)
      metadata = {
        sync_id: @sync&.id,
        enable_banking_item_id: enable_banking_item.id,
        enable_banking_account_id: account&.id,
        operation: operation.to_s,
        connection_status: enable_banking_item.status,
        error_class: error&.class&.name
      }.compact.merge(context)

      metadata.merge!(provider_error_metadata(error)) if error.is_a?(Provider::EnableBanking::EnableBankingError)

      DebugLogEntry.capture(
        category: "provider_sync_error",
        level: level,
        message: message,
        source: self.class.name,
        provider_key: "enable_banking",
        family: enable_banking_item.family,
        metadata: metadata
      )
    end

    def provider_error_metadata(error)
      {
        error_type: error.error_type.to_s,
        http_status: error.http_status,
        provider_error: sanitized_provider_codes(error.response_data).presence
      }.compact
    end

    def sanitized_provider_codes(response_data)
      return {} unless response_data.is_a?(Hash)

      data = response_data.with_indifferent_access
      codes = { error: data[:error], code: data[:code] }
      codes[:detail_error_name] = data[:detail][:error_name] if data[:detail].is_a?(Hash)
      codes.select do |_, value|
        value.is_a?(String) && value.length <= 80 && value.match?(/\A[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\z/)
      end
    end

    def fetch_and_ingest_evidence(enable_banking_account, source, balance_info: nil)
      counts = { received_count: 0, inserted_count: 0, duplicate_count: 0, differing_count: 0, batches_created: 0 }
      start_date = determine_sync_start_date(source)

      all_transactions, complete, pending_listed = fetch_all_transactions(enable_banking_account, start_date)
      counts[:fetched_count] = all_transactions.size

      # Pending authorizations are real spending for Relay: they are kept as
      # provisional evidence. They skip the date filter because the bank lists
      # them as pending today, whatever date they carry. Some ASPSPs ignore date_from.
      pending, booked = all_transactions.partition { |tx| BankEvidence::EnableBankingFormat.pending?(tx) }
      items = (filter_transactions_by_date(booked, start_date) + pending).filter_map { |tx| BankEvidence::EnableBankingFormat.item(tx) }
      pending_items = items.select { |item| item["pending"] }
      counts[:pending_count] = pending_items.size

      # A complete listing is the bank's current set of pending movements: the
      # ones it no longer lists were booked (and arrive as booked) or cancelled.
      if complete && pending_listed
        digests = pending_items.map { |item| BankEvidence::Item.new(item, default_currency: source.currency).content_digest }
        counts[:pending_discarded_count] = source.discard_stale_pending!(digests)
      end

      chunks = chunk_items_by_day(items)
      label = "Enable Banking (#{enable_banking_item.aspsp_name.presence || enable_banking_item.name})"
      origin = "enable_banking:#{enable_banking_item.id}"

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

        counts[:received_count] += batch.received_count
        counts[:inserted_count] += batch.inserted_count
        counts[:duplicate_count] += batch.duplicate_count
        counts[:differing_count] += batch.differing_count
        counts[:batches_created] += 1
      end

      counts.merge(success: complete, error: ("Enable Banking transaction pagination was incomplete" unless complete))
    rescue Provider::EnableBanking::EnableBankingError => e
      counts.merge(success: false, error: handle_sync_error(e), **provider_error_metadata(e))
    rescue => e
      capture_sync_issue("Enable Banking bank evidence ingestion failed", :ingestion,
        account: enable_banking_account, error: e, bank_evidence_source_id: source&.id, **counts)
      counts.merge(success: false, error: handle_sync_error(e))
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

    # Booked and pending movements in one request (no status filter), so pending
    # authorizations cost no extra call against the bank's daily access limit.
    # An ASPSP that refuses the unfiltered request falls back to BOOK only; that
    # listing says nothing about pending movements (third value false).
    def fetch_all_transactions(enable_banking_account, start_date)
      psu_headers = enable_banking_item.build_psu_headers
      transactions, complete = fetch_paginated_transactions(enable_banking_account, start_date: start_date,
        transaction_status: nil, psu_headers: psu_headers)
      [ transactions, complete, true ]
    rescue Provider::EnableBanking::EnableBankingError => e
      raise unless [ :validation_error, :bad_request ].include?(e.error_type) && !e.wrong_transactions_period?

      transactions, complete = fetch_paginated_transactions(enable_banking_account, start_date: start_date,
        transaction_status: "BOOK", psu_headers: psu_headers)
      [ transactions, complete, false ]
    end

    def fetch_paginated_transactions(enable_banking_account, start_date:, transaction_status:, psu_headers: {})
      all_transactions = []
      continuation_key = nil
      pages_read = 0

      loop do
        begin
          transactions_data = enable_banking_provider.get_account_transactions(
            account_id: enable_banking_account.api_account_id,
            date_from: start_date,
            continuation_key: continuation_key,
            transaction_status: transaction_status,
            psu_headers: psu_headers
          )
        rescue Provider::EnableBanking::EnableBankingError => e
          keep_pages = pages_read.positive? && [ :validation_error, :bad_request ].include?(e.error_type) && !e.wrong_transactions_period?
          capture_sync_issue("Enable Banking transaction request failed", :transactions, account: enable_banking_account,
            error: e, page: pages_read + 1, pages_kept: keep_pages ? pages_read : 0,
            transactions_kept: keep_pages ? all_transactions.size : 0, transactions_fetched: all_transactions.size)
          raise unless keep_pages

          return [ all_transactions, false ]
        end

        all_transactions.concat(transactions_data[:transactions] || [])
        pages_read += 1
        next_key = transactions_data[:continuation_key]
        return [ all_transactions, true ] if next_key.blank?

        if next_key == continuation_key || pages_read >= MAX_PAGINATION_PAGES
          reason = next_key == continuation_key ? "repeated_continuation_key" : "page_limit"
          capture_sync_issue("Enable Banking transaction pagination stopped early", :transactions, account: enable_banking_account,
            reason: reason, pages_kept: pages_read, transactions_kept: all_transactions.size)
          return [ all_transactions, false ]
        end

        continuation_key = next_key
      end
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

    def determine_sync_start_date(source)
      return limit_to_available_history(window_start_date) if window_start_date.present?

      user_start_date = enable_banking_item.sync_start_date
      first_booked, last_booked = source.records.pick(Arel.sql("MIN(booked_on)"), Arel.sql("MAX(booked_on)"))

      if last_booked.nil?
        # Initial download: configured start date or default 3 months
        limit_to_available_history(user_start_date || 3.months.ago.to_date)
      elsif user_start_date.present? && first_booked.present? && user_start_date < first_booked && extended_history_available?
        # Backfill: user moved sync_start_date earlier than existing coverage.
        # Only attempted right after authorization; a bank without movements on
        # sync_start_date would otherwise request the full history on every sync.
        user_start_date
      else
        # Incremental sync with a 7-day overlap window; deduplication absorbs repeats
        incremental_start = last_booked - 7.days
        start = user_start_date && incremental_start < user_start_date ? user_start_date : incremental_start
        limit_to_available_history(start)
      end
    end

    def extended_history_available?
      @session_authorized_at.nil? || Time.current <= @session_authorized_at + EXTENDED_HISTORY_WINDOW
    end

    def limit_to_available_history(start_date)
      return start_date if start_date.nil? || extended_history_available?

      [ start_date, RECENT_HISTORY_DAYS.days.ago.to_date ].max
    end

    def parse_session_time(value)
      Time.zone.parse(value.to_s) if value.present?
    rescue ArgumentError
      nil
    end
end
