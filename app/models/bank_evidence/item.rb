require "digest"

# One bank line in the canonical ingestion contract, normalized and validated.
#
# The amount is absolute and `direction` says whether money came in (credit)
# or went out (debit), as on a bank statement. Text keeps the bank's wording;
# only surrounding and repeated whitespace is collapsed.
#
# Two keys are derived from the normalized fields:
# - identity_base: what makes two lines the same bank movement (date,
#   direction, amount, currency, bank reference, counterparty and texts,
#   compared case-insensitively). Informational fields (value date, balance,
#   codes, FX details, raw payload) are left out, so the same movement sent
#   later with more detail is still recognised.
# - content_digest: SHA-256 of every stored field, raw payload included, to
#   verify a record was not altered and to report duplicates that differ.
#
# `pending` marks a provisional movement the bank has not booked yet. It joins
# both keys only when true, so booked lines keep the keys they always had and
# a pending line never absorbs (or is absorbed by) its booked counterpart.
class BankEvidence::Item
  FIELDS = %w[
    booked_on value_date amount direction currency description counterparty_name counterparty_account
    remittance_information bank_reference bank_transaction_code merchant_category_code balance_after
    original_amount original_currency exchange_rate pending raw
  ].freeze
  DIRECTIONS = %w[credit debit].freeze
  TEXT_LIMITS = {
    "description" => 1000, "counterparty_name" => 255, "counterparty_account" => 64, "remittance_information" => 2000,
    "bank_reference" => 255, "bank_transaction_code" => 64, "merchant_category_code" => 8
  }.freeze
  IDENTITY_FIELDS = %w[booked_on direction amount currency bank_reference counterparty_name description remittance_information].freeze
  DIGEST_FIELDS = (FIELDS - %w[raw pending]).freeze
  MAX_RAW_BYTES = 32.kilobytes
  MAX_INTEGER_DIGITS = 15
  KEY_VERSION = "v1".freeze

  attr_reader :errors, :attributes

  def initialize(input, default_currency:, index: nil)
    @input = input
    @default_currency = default_currency
    @label = index.nil? ? "item" : "items[#{index}]"
    @errors = []
    @attributes = normalize
  end

  def valid?
    errors.empty?
  end

  def booked_on
    attributes["booked_on"]
  end

  def pending?
    attributes["pending"] == true
  end

  def identity_base
    @identity_base ||= self.class.identity_base(attributes)
  end

  def identity_key(occurrence)
    self.class.identity_key(identity_base, occurrence)
  end

  def content_digest
    @content_digest ||= self.class.content_digest(attributes, raw_payload)
  end

  # Canonical JSON text of the raw payload (keys sorted), or nil.
  def raw_payload
    @raw_payload
  end

  # The canonical form, as hashed into the batch's payload digest.
  def canonical
    self.class.canonical_values(attributes).merge("raw" => raw_payload)
  end

  def record_attributes
    attributes.except("raw").merge("raw_payload" => raw_payload)
  end

  class << self
    def identity_base(attributes)
      values = canonical_values(attributes)
      base = IDENTITY_FIELDS.map { |field| field.in?(%w[booked_on direction amount currency]) ? values[field] : values[field]&.downcase }
      base << "pending" if attributes["pending"] == true
      base.to_json
    end

    def identity_key(base, occurrence)
      Digest::SHA256.hexdigest([ KEY_VERSION, base, occurrence ].join("\x1F"))
    end

    def content_digest(attributes, raw_payload)
      values = canonical_values(attributes)
      parts = [ KEY_VERSION, DIGEST_FIELDS.map { |field| values[field] }, raw_payload ]
      parts << "pending" if attributes["pending"] == true
      Digest::SHA256.hexdigest(parts.to_json)
    end

    # Strings in a stable form: ISO dates and plain decimals ("45.1", "-3.0").
    def canonical_values(attributes)
      DIGEST_FIELDS.to_h do |field|
        value = attributes[field]
        value = case value
        when Date then value.iso8601
        when BigDecimal, Numeric then value.to_d.to_s("F")
        else value
        end
        [ field, value ]
      end
    end

    # Sorted keys at every level, so equal payloads always hash alike.
    def canonical_json(value)
      deep_sort(value).to_json
    end

    private
      def deep_sort(value)
        case value
        when Hash then value.to_h { |key, item| [ key.to_s, deep_sort(item) ] }.sort.to_h
        when Array then value.map { |item| deep_sort(item) }
        else value
        end
      end
  end

  private
    def normalize
      unless @input.is_a?(Hash)
        @errors << "#{@label} must be an object"
        return {}
      end
      data = @input.to_h.transform_keys(&:to_s)
      unknown = data.keys - FIELDS
      @errors << "#{@label} has unknown fields: #{unknown.first(5).join(', ')}" if unknown.any?

      result = {}
      result["booked_on"] = date(data["booked_on"], "booked_on", required: true)
      result["value_date"] = date(data["value_date"], "value_date")
      result["amount"] = decimal(data["amount"], "amount", required: true, scale: 4, absolute: true)
      result["direction"] = data["direction"].to_s
      @errors << "#{@label}.direction must be credit or debit" unless result["direction"].in?(DIRECTIONS)
      result["currency"] = currency(data["currency"].presence || @default_currency, "currency")
      TEXT_LIMITS.each { |field, limit| result[field] = text(data[field], field, limit) }
      result["balance_after"] = decimal(data["balance_after"], "balance_after", scale: 4)
      result["original_amount"] = decimal(data["original_amount"], "original_amount", scale: 4, absolute: true)
      result["original_currency"] = data["original_currency"].present? ? currency(data["original_currency"], "original_currency") : nil
      result["pending"] = boolean(data["pending"], "pending")
      result["exchange_rate"] = decimal(data["exchange_rate"], "exchange_rate", scale: 10, positive: true, integer_digits: 9)
      @raw_payload = raw(data["raw"])
      result
    end

    def date(value, field, required: false)
      if value.blank?
        @errors << "#{@label}.#{field} is required" if required
        return
      end
      return value if value.is_a?(Date)

      string = value.to_s
      raise Date::Error unless string.match?(/\A\d{4}-\d{2}-\d{2}\z/)
      Date.iso8601(string)
    rescue Date::Error
      @errors << "#{@label}.#{field} must be a YYYY-MM-DD date"
      nil
    end

    def decimal(value, field, scale:, required: false, absolute: false, positive: false, integer_digits: MAX_INTEGER_DIGITS)
      if value.nil? || value == ""
        @errors << "#{@label}.#{field} is required" if required
        return
      end
      # Floats are refused: their binary value is not what the bank printed.
      string = case value
      when String then value.strip
      when Integer then value.to_s
      when BigDecimal then value.to_s("F")
      end
      unless string&.match?(/\A-?\d+(\.\d+)?\z/)
        @errors << "#{@label}.#{field} must be a decimal string such as \"45.10\""
        return
      end
      number = BigDecimal(string)
      decimals = string[/\.(\d+)\z/, 1].to_s.sub(/0+\z/, "").length
      @errors << "#{@label}.#{field} has more than #{scale} decimals" if decimals > scale
      @errors << "#{@label}.#{field} is too large" if number.abs >= BigDecimal(10)**integer_digits
      @errors << "#{@label}.#{field} must not be negative (use direction)" if absolute && number.negative?
      @errors << "#{@label}.#{field} must be positive" if positive && !number.positive?
      number.zero? ? BigDecimal("0") : number
    end

    def boolean(value, field)
      return false if value.nil?
      return value if value == true || value == false

      @errors << "#{@label}.#{field} must be true or false"
      false
    end

    def currency(value, field)
      code = value.to_s.strip.upcase
      @errors << "#{@label}.#{field} must be a known ISO currency code" unless BankEvidence.known_currency?(code)
      code
    end

    def text(value, field, limit)
      return if value.nil?
      unless value.is_a?(String)
        @errors << "#{@label}.#{field} must be text"
        return
      end
      normalized = value.gsub(/[[:space:]&&[^\n]]+/, " ").split("\n").map(&:strip).reject(&:empty?).join("\n").presence
      @errors << "#{@label}.#{field} is longer than #{limit} characters" if normalized && normalized.length > limit
      normalized
    end

    def raw(value)
      return if value.nil?
      unless value.is_a?(Hash)
        @errors << "#{@label}.raw must be an object"
        return
      end
      json = self.class.canonical_json(value)
      @errors << "#{@label}.raw is larger than #{MAX_RAW_BYTES / 1.kilobyte} KiB" if json.bytesize > MAX_RAW_BYTES
      json
    end
end
