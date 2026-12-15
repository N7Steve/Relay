class EnableBankingItem < ApplicationRecord
  include Syncable, Provided, Unlinking, Encryptable, DestroyableLater

  enum :status, { good: "good", requires_update: "requires_update" }, default: :good

  # Encrypt sensitive credentials and raw payloads if ActiveRecord encryption is configured
  if encryption_ready?
    encrypts :client_certificate, deterministic: true
    encrypts :session_id, deterministic: true
    encrypts :raw_payload
    encrypts :raw_institution_payload
  end

  validates :name, presence: true
  validates :country_code, presence: true
  validates :application_id, presence: true
  validates :client_certificate, presence: true, on: :create

  belongs_to :family
  has_one_attached :logo, dependent: :purge_later

  has_many :enable_banking_accounts, dependent: :destroy
  has_many :bank_evidence_sources, through: :enable_banking_accounts
  has_many :accounts, through: :enable_banking_accounts

  scope :active, -> { where(scheduled_for_deletion: false) }
  scope :syncable, -> { active }
  scope :ordered, -> { order(created_at: :desc) }
  scope :needs_update, -> { where(status: :requires_update) }

  # Nullify last_psu_ip once it's no longer needed for provider sync — either the
  # consent session has actually expired, or (for items that never completed
  # authorization, so session_expires_at is nil) once the ASPSP-accepted consent
  # duration we stored at request time (requested_consent_valid_until) has
  # elapsed, or — only if that wasn't recorded either — once the configured
  # fallback window has elapsed since the record was last touched. Checking
  # requested_consent_valid_until first prevents retaining the PSU IP past a
  # shorter duration the ASPSP actually accepted (it can be less than the
  # configured ceiling) for authorizations that never reached session creation.
  scope :with_stale_psu_ip, -> {
    fallback_cutoff = Rails.configuration.x.enable_banking.consent_days.days.ago
    where.not(last_psu_ip: nil).where(
      "(session_expires_at IS NOT NULL AND session_expires_at <= :now) OR " \
      "(session_expires_at IS NULL AND requested_consent_valid_until IS NOT NULL AND requested_consent_valid_until <= :now) OR " \
      "(session_expires_at IS NULL AND requested_consent_valid_until IS NULL AND updated_at <= :fallback_cutoff)",
      now: Time.current, fallback_cutoff: fallback_cutoff
    )
  }

  def credentials_configured?
    application_id.present? && client_certificate.present? && country_code.present?
  end

  def session_valid?
    session_id.present? && (session_expires_at.nil? || session_expires_at > Time.current)
  end

  def session_expired?
    session_id.present? && session_expires_at.present? && session_expires_at <= Time.current
  end

  # A provider-confirmed invalid session can still have an unexpired local date.
  def needs_authorization?
    !session_valid? || requires_update?
  end

  validate :psu_type_in_aspsp_types

  def psu_type_in_aspsp_types
    return if psu_type.blank? || aspsp_psu_types.blank?
    unless aspsp_psu_types.include?(psu_type)
      errors.add(:psu_type, "must be one of the ASPSP supported types")
    end
  end

  # Start the OAuth authorization flow
  # @param aspsp_name [String] Name of the selected ASPSP
  # @param redirect_url [String] Callback URL
  # @param state [String, nil] State parameter (passed through to callback)
  # @param psu_type [String] "personal" or "business"
  # @param aspsp_data [Hash, nil] Full ASPSP object from GET /aspsps (used to store metadata)
  # @param language [String, nil] Two-letter language code
  # @return [String] Redirect URL for the user
  def start_authorization(aspsp_name:, redirect_url:, state: nil, psu_type: "personal",
                          aspsp_data: nil, language: nil)
    provider = enable_banking_provider
    raise StandardError.new("Enable Banking provider is not configured") unless provider

    validated_psu_type = psu_type
    selected_method = nil

    # Store ASPSP metadata before calling provider so it's available even if auth fails
    if aspsp_data.present?
      aspsp_data = aspsp_data.with_indifferent_access
      aspsp_types = Array(aspsp_data[:psu_types]).map(&:to_s)

      # If the requested PSU type isn't supported by this ASPSP, fall back to the
      # first type it advertises rather than failing outright.
      validated_psu_type = if psu_type.present? && aspsp_types.include?(psu_type)
        psu_type
      elsif aspsp_types.any?
        aspsp_types.first
      else
        psu_type
      end

      selected_method = select_auth_method(aspsp_data, validated_psu_type)

      update!(
        aspsp_required_psu_headers: aspsp_data[:required_psu_headers] || [],
        aspsp_maximum_consent_validity: aspsp_data[:maximum_consent_validity],
        aspsp_auth_approach: selected_method&.dig(:approach),
        aspsp_psu_types: aspsp_types
      )
    end

    result = provider.start_authorization(
      aspsp_name: aspsp_name,
      aspsp_country: country_code,
      redirect_url: redirect_url,
      state: state,
      psu_type: validated_psu_type,
      maximum_consent_validity: aspsp_maximum_consent_validity,
      language: language,
      auth_method: selected_method&.dig(:name)
    )

    attributes = {
      authorization_id: result[:authorization_id],
      aspsp_name: aspsp_name,
      requested_consent_valid_until: result[:requested_valid_until]
    }
    attributes[:psu_type] = validated_psu_type if validated_psu_type.present?

    update!(attributes)

    result[:url]
  end

  # Shared entry point for both initial authorization and reauthorization.
  # Re-fetches ASPSP metadata (so the auth method / PSU type selection and the
  # stored approach stay accurate) and starts the provider authorization. The
  # re-fetch — rather than caching the full ASPSP object in the session — keeps
  # us under the 4KB session cookie limit.
  # @return [String] Redirect URL for the user
  def begin_authorization!(redirect_url:, state:, language: nil, psu_type: nil, aspsp_name: nil)
    name = aspsp_name.presence || self.aspsp_name
    raise StandardError.new("No bank selected for this connection") if name.blank?

    start_authorization(
      aspsp_name: name,
      redirect_url: redirect_url,
      state: state,
      psu_type: psu_type.presence || self.psu_type || "personal",
      aspsp_data: fetch_aspsp_data(name),
      language: language
    )
  end

  # Complete the authorization flow with the code from callback
  def complete_authorization(code:)
    provider = enable_banking_provider
    raise StandardError.new("Enable Banking provider is not configured") unless provider

    result = provider.create_session(code: code)

    # Reload under the lock: a sync may have flagged the previous session while
    # create_session was in flight, even if this instance still reads as good.
    with_lock do
      update!(
        session_id: result[:session_id],
        session_expires_at: parse_session_expiry(result),
        authorization_id: nil,
        requested_consent_valid_until: nil,
        status: :good
      )
      import_accounts_from_session(result[:accounts] || [])
    end

    result
  end

  def match_session_accounts(accounts_data)
    snapshots = accounts_data.map(&:with_indifferent_access)
    primary_hashes = snapshots.filter_map { |data| data[:identification_hash].presence }
    shared_hashes = snapshots.flat_map do |data|
      [ data[:identification_hash], *data[:identification_hashes] ].compact_blank.uniq
    end.tally.select { |_, count| count > 1 }.keys

    matches = snapshots.map do |data|
      [ data, find_session_account(data, shared_hashes: shared_hashes, primary_hashes: primary_hashes) ]
    end
    matched_ids = matches.filter_map { |_, account| account&.id }
    if matched_ids.uniq.size != matched_ids.size
      raise ArgumentError, "Enable Banking returned ambiguous account identification hashes"
    end

    matches
  end

  def find_session_account(account_data, shared_hashes: [], primary_hashes: [])
    primary_hash = account_data[:identification_hash].presence
    alternative_hashes = Array(account_data[:identification_hashes]) - shared_hashes
    hashes = [ primary_hash, *alternative_hashes ].compact_blank.uniq
    return enable_banking_accounts.find_by(uid: account_data[:uid]) if hashes.empty?

    matches = enable_banking_accounts.where(uid: hashes).or(
      enable_banking_accounts.where("identification_hashes ?| ARRAY[:hashes]", hashes: hashes)
    ).includes(:bank_evidence_source).to_a
    matches.reject! do |account|
      stored_primary = account.raw_payload&.dig("identification_hash")
      stored_primary != primary_hash && primary_hashes.include?(stored_primary)
    end
    return matches.first unless matches.many?

    primary_matches = matches.select do |account|
      primary_hash && (account.uid == primary_hash || account.raw_payload&.dig("identification_hash") == primary_hash)
    end
    linked_matches = matches.select(&:linked_to_evidence?)
    linked_primary_matches = primary_matches & linked_matches
    # A previous renewal could have created an unlinked duplicate under a new
    # primary hash. Its original local UID must be among the returned hashes.
    linked_historical_matches = linked_matches.select { |account| hashes.include?(account.uid) }

    candidates = linked_primary_matches.presence || linked_historical_matches.presence || primary_matches.presence
    candidates ||= linked_matches.presence || matches
    raise ArgumentError, "Enable Banking returned ambiguous account identification hashes" if candidates.many?

    candidates.first
  end

  def mark_session_for_update!(expected_session_id, local_expiry: false)
    with_lock do
      next false if session_id != expected_session_id || (local_expiry && session_valid?)
      next true if local_expiry && requires_update?

      requires_update? ? touch : update!(status: :requires_update)
    end
  end

  def confirm_session_access!(expected_session_id, checked_at:)
    with_lock do
      # A concurrent worker can discover the bank revoked this session during the download.
      next false unless requires_update? && session_id == expected_session_id && session_valid? && updated_at == checked_at

      update!(status: :good)
    end
  end

  # Reconcile the locally-stored session expiry with what the API reports.
  # The session info returned by GET /sessions carries the authoritative
  # access.valid_until; persisting it on every sync keeps session_valid? accurate
  # and avoids both premature "expired" states and stale "still valid" states.
  def reconcile_session_expiry!(session_data)
    return unless session_data.is_a?(Hash)

    valid_until = session_data.dig(:access, :valid_until) || session_data.dig("access", "valid_until")
    return if valid_until.blank?

    parsed = Time.zone.parse(valid_until.to_s)
    return if parsed.nil? || parsed == session_expires_at

    expected_session_id = session_id
    with_lock do
      next false if session_id != expected_session_id

      update!(session_expires_at: parsed)
    end
  rescue ArgumentError, TypeError, ActiveRecord::ActiveRecordError => e
    # Best-effort reconciliation: swallow bad timestamps (ArgumentError/TypeError)
    # as well as validation/locking failures from update! (RecordInvalid,
    # StaleObjectError) so a sync is never derailed by expiry bookkeeping.
    Rails.logger.warn "EnableBankingItem #{id} - Failed to reconcile session expiry: #{e.message}"
  end

  def import_latest_enable_banking_data(window_start_date: nil, sync: nil)
    if session_valid?
      provider = enable_banking_provider
      raise "Enable Banking provider is not configured" unless provider
    end

    EnableBankingItem::Importer.new(self, enable_banking_provider: provider, window_start_date: window_start_date, sync: sync).import
  rescue => e
    Rails.logger.error "EnableBankingItem #{id} - Failed to import data: #{e.message}"
    raise
  end

  def upsert_enable_banking_snapshot!(accounts_snapshot)
    assign_attributes(
      raw_payload: accounts_snapshot
    )

    save!
  end

  def has_completed_initial_setup?
    bank_evidence_sources.any?
  end

  def linked_accounts_count
    enable_banking_accounts.joins(:bank_evidence_source).count
  end

  def unlinked_accounts_count
    enable_banking_accounts.left_joins(:bank_evidence_source).where(bank_evidence_sources: { id: nil }).count
  end

  def total_accounts_count
    enable_banking_accounts.count
  end

  def sync_status_summary
    latest = latest_sync
    return nil unless latest

    if latest.sync_stats.present?
      stats = latest.sync_stats
      total = stats["total_accounts"] || 0
      linked = stats["linked_accounts"] || 0
      unlinked = stats["unlinked_accounts"] || 0

      if total == 0
        "No accounts found"
      elsif linked > 0
        "#{linked} #{'account'.pluralize(linked)} synced"
      else
        "#{unlinked} need setup"
      end
    else
      total_accounts = enable_banking_accounts.count
      linked_count = linked_accounts_count
      unlinked_count = total_accounts - linked_count

      if total_accounts == 0
        "No accounts found"
      elsif linked_count > 0
        "#{linked_count} #{'account'.pluralize(linked_count)} synced"
      else
        "#{unlinked_count} need setup"
      end
    end
  end

  def institution_display_name
    aspsp_name.presence || institution_name.presence || institution_domain.presence || name
  end

  def connected_institutions
    enable_banking_accounts.includes(:account)
                           .where.not(institution_metadata: nil)
                           .map { |acc| acc.institution_metadata }
                           .uniq { |inst| inst["name"] || inst["institution_name"] }
  end

  def institution_summary
    institutions = connected_institutions
    case institutions.count
    when 0
      aspsp_name.presence || "No institutions connected"
    when 1
      institutions.first["name"] || institutions.first["institution_name"] || "1 institution"
    else
      "#{institutions.count} institutions"
    end
  end

  # Revoke the session with Enable Banking
  def revoke_session
    return unless session_id.present?

    provider = enable_banking_provider
    return unless provider

    begin
      provider.delete_session(session_id: session_id)
    rescue Provider::EnableBanking::EnableBankingError => e
      Rails.logger.warn "EnableBankingItem #{id} - Failed to revoke session: #{e.message}"
    ensure
      update!(
        session_id: nil,
        session_expires_at: nil,
        authorization_id: nil,
        last_psu_ip: nil
      )
    end
  end

  private

    # Authentication approach preference, lowest number wins.
    # REDIRECT is the smoothest (PSU authenticates entirely on the ASPSP page).
    # DECOUPLED works through Enable Banking's hosted page (push-to-app / photoTAN
    # / chipTAN). EMBEDDED is last resort (handled by the hosted page too).
    AUTH_APPROACH_PRIORITY = { "REDIRECT" => 0, "DECOUPLED" => 1, "EMBEDDED" => 2 }.freeze

    # Choose the best authentication method for the given PSU type.
    # Returns a hash with :name and :approach, or nil when the ASPSP exposes no
    # API-selectable methods (Enable Banking then falls back to its default).
    def select_auth_method(aspsp_data, psu_type)
      methods = Array(aspsp_data[:auth_methods]).map(&:with_indifferent_access)
      return nil if methods.empty?

      # Hidden methods aren't surfaced on Enable Banking's hosted page, so we don't
      # auto-select one (the PSU couldn't complete it). If every method is hidden,
      # return nil and let /auth fall back to the ASPSP's default rather than
      # forcing a non-selectable method.
      methods = methods.reject { |m| ActiveModel::Type::Boolean.new.cast(m[:hidden_method]) }
      return nil if methods.empty?

      # Prefer methods that match the chosen PSU type; if none declare a psu_type
      # (or none match), consider all of them.
      matching = methods.select { |m| m[:psu_type].blank? || m[:psu_type].to_s == psu_type.to_s }
      candidates = matching.presence || methods

      best = candidates.min_by { |m| AUTH_APPROACH_PRIORITY.fetch(m[:approach].to_s, 99) }
      return nil unless best

      { name: best[:name], approach: best[:approach] }
    end

    # Fetch the ASPSP object for a given name from the provider's /aspsps list.
    # Returns a HashWithIndifferentAccess, or nil if unavailable.
    def fetch_aspsp_data(aspsp_name)
      provider = enable_banking_provider
      return nil unless provider

      response = provider.get_aspsps(country: country_code)
      raw_aspsps = response[:aspsps] || response["aspsps"] || []
      raw_aspsps.find { |a| (a[:name] || a["name"]) == aspsp_name }&.with_indifferent_access
    rescue Provider::EnableBanking::EnableBankingError => e
      Rails.logger.warn "EnableBankingItem #{id} - could not fetch ASPSP metadata for #{aspsp_name}: #{e.message}"
      nil
    end

    def parse_session_expiry(session_result)
      # Prefer the duration actually accepted by the ASPSP during start_authorization
      # (which may be shorter than the configured ceiling, e.g. after a fallback retry)
      # over the global default, so session_valid? doesn't outlive the real consent.
      default_expiry = requested_consent_valid_until || Rails.configuration.x.enable_banking.consent_days.days.from_now

      if session_result[:access].present? && session_result[:access][:valid_until].present?
        parsed = Time.zone.parse(session_result[:access][:valid_until])
        parsed || default_expiry
      else
        default_expiry
      end
    rescue ArgumentError, TypeError => e
      Rails.logger.warn "EnableBankingItem #{id} - Failed to parse session expiry: #{e.message}"
      default_expiry
    end

    def import_accounts_from_session(accounts_data)
      return if accounts_data.blank?

      matches = match_session_accounts(accounts_data)
      primary_hashes = matches.filter_map { |data, _| data[:identification_hash].presence }
      matches.each do |data, account|
        primary_hash = data[:identification_hash]
        # A previous sync could have stored this account under a different
        # account's primary hash after matching a shared alternative.
        if account && primary_hash.present? && account.uid != primary_hash && primary_hashes.include?(account.uid)
          account.update!(uid: primary_hash)
        end
      end

      matches.each do |account_data, enable_banking_account|
        uid = account_data[:identification_hash] || account_data[:uid]
        next unless uid.present?

        enable_banking_account ||= enable_banking_accounts.build(uid: uid)
        enable_banking_account.upsert_enable_banking_snapshot!(account_data)
      end
    end
end
