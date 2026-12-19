# frozen_string_literal: true

class Api::V1::TransactionsController < Api::V1::BaseController
  include Pagy::Backend

  TRANSACTION_TYPES = %w[income expense transfer].freeze
  UNCATEGORIZED_CATEGORY_FILTER = "uncategorized"

  # Ensure proper scope authorization for read vs write access
  before_action :ensure_read_scope, only: [ :index, :show ]
  before_action :ensure_write_scope, only: [ :create, :update, :destroy ]
  before_action :set_transaction, only: [ :show, :update, :destroy ]
  before_action :authorize_transaction_update!, only: :update
  before_action -> { api_access.require_account!(@entry.account, :write) }, only: :destroy
  before_action -> { validate_api_references!(transaction_params) }, only: [ :create, :update ]
  before_action :authorize_transfer_write!, only: [ :update, :destroy ]
  before_action :authorize_locked_movement!, only: [ :update, :destroy ]

  def index
    family = current_resource_owner.family
    # A family manager opens another member's account through Family: asking
    # for it by id reaches it, but it never joins the unfiltered list.
    accounts = account_filter? ? family.accounts.reachable_by(current_resource_owner) : family.accounts.accessible_by(current_resource_owner)
    accessible_account_ids = accounts
      .where.not(status: "pending_deletion")
      .select(:id)
    transactions_query = family.transactions
      .joins(:entry).where(entries: { account_id: accessible_account_ids })

    # Apply filters
    transactions_query = apply_filters(transactions_query)

    # Apply search
    transactions_query = apply_search(transactions_query) if params[:search].present?

    # Include necessary associations for efficient queries
    transactions_query = transactions_query.includes(
      { entry: { account: :household_members } },
      :category, :merchant, :tags,
      { recorded_household_contribution: { contributor: { profile_image_attachment: :blob } } },
      transfer_as_outflow: { inflow_transaction: { entry: { account: [ :household_members, { owner: { profile_image_attachment: :blob } } ] } } },
      transfer_as_inflow: { outflow_transaction: { entry: { account: [ :household_members, { owner: { profile_image_attachment: :blob } } ] } } }
    ).reverse_chronological

    # Handle pagination with Pagy
    @pagy, @transactions = pagy(
      transactions_query,
      page: safe_page_param,
      limit: safe_per_page_param
    )

    # Make per_page available to the template
    @per_page = safe_per_page_param
    @split_parent_ids = Entry.where(parent_entry_id: @transactions.map { |transaction| transaction.entry.id })
      .distinct.pluck(:parent_entry_id).to_set
    @edit_locks = Transaction::EditPolicy.locks_for(@transactions)
    @consolidated_through = Account::Consolidation.where(account_id: @transactions.map { |transaction| transaction.entry.account_id }.uniq)
      .group(:account_id).maximum(:as_of)

    # Rails will automatically use app/views/api/v1/transactions/index.json.jbuilder
    render :index

  rescue => e
    raise if api_client_error?(e)
    Rails.logger.error "TransactionsController#index error: #{e.message}"
    Rails.logger.error e.backtrace.join("\n")

    render json: {
      error: "internal_server_error",
      message: "An unexpected error occurred"
    }, status: :internal_server_error
  end

  def show
    # Rails will automatically use app/views/api/v1/transactions/show.json.jbuilder
    render :show

  rescue => e
    raise if api_client_error?(e)
    Rails.logger.error "TransactionsController#show error: #{e.message}"
    Rails.logger.error e.backtrace.join("\n")

    render json: {
      error: "internal_server_error",
      message: "An unexpected error occurred"
    }, status: :internal_server_error
  end

  def create
    family = current_resource_owner.family

    # Validate account_id is present
    unless account_id_param.present?
      render json: {
        error: "validation_failed",
        message: "Account ID is required",
        errors: [ "Account ID is required" ]
      }, status: :unprocessable_entity
      return
    end

    if idempotency_source_param.present? && idempotency_external_id.blank?
      render json: {
        error: "validation_failed",
        message: "Source requires external_id",
        errors: [ "Source requires external_id" ]
      }, status: :unprocessable_entity
      return
    end

    account = family.accounts.writable_by(current_resource_owner).find(account_id_param)
    if account.managed_portfolio?
      message = "Managed portfolios take value updates, contributions and withdrawals, not transactions"
      render json: { error: "validation_failed", message: message, errors: [ message ] }, status: :unprocessable_entity
      return
    end
    validate_transaction_input!
    return if performed?

    if idempotency_key_requested? && (existing_entry = existing_idempotent_entry(account))
      return render_existing_idempotent_entry(existing_entry)
    end

    @entry = account.entries.new(entry_params_for_create)

    if @entry.save
      @entry.lock_saved_attributes!
      @entry.transaction.lock_attr!(:tag_ids) if @entry.transaction.tags.any?
      @entry.mark_user_modified! if user_modified_requested?
      @entry.sync_account_later

      @transaction = @entry.transaction
      render :show, status: :created
    else
      render json: {
        error: "validation_failed",
        message: "Transaction could not be created",
        errors: @entry.errors.full_messages
      }, status: :unprocessable_entity
    end

  rescue ActiveRecord::RecordNotUnique
    if idempotency_key_requested? && account && (existing_entry = existing_idempotent_entry(account))
      render_existing_idempotent_entry(existing_entry)
    else
      raise
    end
  rescue => e
    raise if api_client_error?(e)
    Rails.logger.error "TransactionsController#create error: #{e.message}"
    Rails.logger.error e.backtrace.join("\n")

    render json: {
      error: "internal_server_error",
      message: "An unexpected error occurred"
    }, status: :internal_server_error
  end

  def update
    validate_transaction_input!
    return if performed?
    if @entry.split_child?
      render json: { error: "validation_failed", message: "Split child transactions cannot be edited directly. Use the split editor." }, status: :unprocessable_entity
      return
    end

    if @entry.split_parent? && split_financial_fields_changed?
      render json: { error: "validation_failed", message: "Split parent amount, date, and type cannot be changed directly. Use the split editor." }, status: :unprocessable_entity
      return
    end

    Entry.transaction do
      if @entry.update(entry_params_for_update)
        # Handle tags separately - only when explicitly provided in the request
        # This allows clearing tags with tag_ids: [] while preserving tags when not specified
        if tags_provided?
          @entry.transaction.tag_ids = transaction_params[:tag_ids] || []
          @entry.transaction.save!
          @entry.transaction.lock_attr!(:tag_ids) if @entry.transaction.tags.any?
        end

        @entry.sync_account_later
        @entry.lock_saved_attributes!
        @entry.mark_user_modified! if user_modified_requested? && api_access.allowed?(@entry.account, :write)

        @transaction = @entry.transaction
        render :show
      else
        render json: {
          error: "validation_failed",
          message: "Transaction could not be updated",
          errors: @entry.errors.full_messages
        }, status: :unprocessable_entity
        raise ActiveRecord::Rollback
      end
    end

  rescue => e
    raise if api_client_error?(e)
    Rails.logger.error "TransactionsController#update error: #{e.message}"
    Rails.logger.error e.backtrace.join("\n")

    render json: {
      error: "internal_server_error",
      message: "An unexpected error occurred"
    }, status: :internal_server_error
  end

  def destroy
    if @entry.split_child?
      render json: { error: "validation_failed", message: "Split child transactions cannot be deleted individually." }, status: :unprocessable_entity
      return
    end

    @entry.destroy!
    @entry.sync_account_later

    render json: {
      message: "Transaction deleted successfully"
    }, status: :ok

  rescue => e
    raise if api_client_error?(e)
    Rails.logger.error "TransactionsController#destroy error: #{e.message}"
    Rails.logger.error e.backtrace.join("\n")

    render json: {
      error: "internal_server_error",
      message: "An unexpected error occurred"
    }, status: :internal_server_error
  end

  private

    def authorize_transfer_write!
      financial_change = action_name == "destroy" || split_financial_fields_changed?
      category_change = !financial_change && transaction_params.key?(:category_id) &&
        transaction_params[:category_id] != @transaction.category_id &&
        (transaction_params[:category_id].nil? || transaction_params[:category_id].present?)
      return unless financial_change || category_change
      return unless (transfer = @transaction.transfer)

      [ transfer.inflow_transaction, transfer.outflow_transaction ].each do |transaction|
        api_access.require_account!(transaction.entry.account, financial_change ? :write : :annotate)
      end
    end

    # Movements a loan's contract, Agenda or a household contribution owns
    # keep what their owner sets (Transaction::EditPolicy).
    def authorize_locked_movement!
      policy = Transaction::EditPolicy.new(@transaction, access: api_access)
      if action_name == "destroy"
        policy.authorize_destroy!
      else
        policy.authorize_change!(params.require(:transaction).keys)
      end
    end

    def authorize_transaction_update!
      api_access.require_account!(@entry.account, :annotate)
      return if api_access.allowed?(@entry.account, :write)

      supplied = params.require(:transaction).keys.map(&:to_s)
      unless (supplied - %w[category_id merchant_id tag_ids notes]).empty?
        raise Api::Access::Forbidden, "This account allows annotations only"
      end
    end

    def validate_transaction_input!
      Api::Input.date(transaction_params[:date], name: "date") if transaction_params[:date].present?
      Api::Input.decimal(transaction_params[:amount], name: "amount") if transaction_params.key?(:amount)
    rescue Api::Input::Invalid => e
      verb = action_name == "create" ? "created" : "updated"
      render json: { error: "validation_failed", message: "Transaction could not be #{verb}", errors: [ e.message.sub(/\Adate/, "Date") ] }, status: :unprocessable_entity
    end

    def account_filter?
      params[:account_id].present? || params[:account_ids].present?
    end

    def set_transaction
      raise ActiveRecord::RecordNotFound unless valid_uuid?(params[:id])

      family = current_resource_owner.family
      @transaction = family.transactions
        .joins(:entry)
        .where(entries: { account_id: family.accounts.reachable_by(current_resource_owner).select(:id) })
        .find(params[:id])
      @entry = @transaction.entry
    rescue ActiveRecord::RecordNotFound
      render json: {
        error: "not_found",
        message: "Transaction not found"
      }, status: :not_found
    end

    def ensure_read_scope
      authorize_scope!(:read)
    end

    def ensure_write_scope
      authorize_scope!(:write)
    end

    def apply_filters(query)
      # Account filtering
      if params[:account_id].present?
        query = query.where(entries: { account_id: params[:account_id] })
      end

      if params[:account_ids].present?
        account_ids = Array(params[:account_ids])
        query = query.where(entries: { account_id: account_ids })
      end

      # Category filtering
      if params[:category_id].present?
        query = query.where(category_id: params[:category_id])
      end

      if params[:category_ids].present?
        query = apply_category_ids_filter(query, Array(params[:category_ids]))
      end

      # Merchant filtering
      if params[:merchant_id].present?
        query = query.where(merchant_id: params[:merchant_id])
      end

      if params[:merchant_ids].present?
        merchant_ids = Array(params[:merchant_ids])
        query = query.where(merchant_id: merchant_ids)
      end

      # Date range filtering
      if params[:start_date].present?
        query = query.where("entries.date >= ?", Api::Input.date(params[:start_date], name: "start_date"))
      end

      if params[:end_date].present?
        query = query.where("entries.date <= ?", Api::Input.date(params[:end_date], name: "end_date"))
      end

      # Amount filtering
      if params[:min_amount].present?
        min_amount = Api::Input.decimal(params[:min_amount], name: "min_amount")
        query = query.where("entries.amount >= ?", min_amount)
      end

      if params[:max_amount].present?
        max_amount = Api::Input.decimal(params[:max_amount], name: "max_amount")
        query = query.where("entries.amount <= ?", max_amount)
      end

      # Size of the movement, whatever its direction
      if params[:min_absolute_amount].present?
        min_absolute = Api::Input.decimal(params[:min_absolute_amount], name: "min_absolute_amount")
        query = query.where("ABS(entries.amount) >= ?", min_absolute)
      end

      if params[:max_absolute_amount].present?
        max_absolute = Api::Input.decimal(params[:max_absolute_amount], name: "max_absolute_amount")
        query = query.where("ABS(entries.amount) <= ?", max_absolute)
      end

      # Tag filtering
      # Only the caller's own tags can filter: other members' tags stay private.
      if params[:tag_ids].present?
        tag_ids = current_resource_owner.family.personal_tags_for(current_resource_owner).where(id: Array(params[:tag_ids])).select(:id)
        query = query.where(
          id: query.joins(:tags).where(tags: { id: tag_ids }).distinct.select(:id)
        )
      end

      # Transaction type filtering (income/expense)
      if params[:type].present?
        case params[:type].downcase
        when "income"
          query = query.where("entries.amount < 0")
        when "expense"
          query = query.where("entries.amount > 0")
        end
      end

      query = apply_types_filter(query, Array(params[:types])) if params[:types].present?

      query
    end

    # Any of the given categories; "uncategorized" adds the rows with nothing
    # to categorize, as the classic list's Uncategorized bucket.
    def apply_category_ids_filter(query, category_ids)
      ids = category_ids.map(&:to_s).uniq
      uncategorized = ids.delete(UNCATEGORIZED_CATEGORY_FILTER).present?
      raise Api::Input::Invalid, "category_ids must be category UUIDs or #{UNCATEGORIZED_CATEGORY_FILTER}" unless ids.all? { |id| valid_uuid?(id) }
      return query.where(category_id: ids) unless uncategorized

      uncategorized_sql = ActiveRecord::Base.sanitize_sql_array([
        "(transactions.category_id IS NULL AND transactions.kind NOT IN (?) AND "         "transactions.extra->>'native_managed_operation' IS NULL AND #{Transaction::WITHOUT_HOUSEHOLD_CONTRIBUTION_SQL})",
        Transaction::UNCATEGORIZED_EXCLUDED_KINDS
      ])
      return query.where(uncategorized_sql) if ids.empty?

      query.where("transactions.category_id IN (?) OR #{uncategorized_sql}", ids)
    end

    # Income, expenses and transfers as the classic list counts them: transfer
    # kinds are transfers whatever their sign, never income or expenses.
    def apply_types_filter(query, types)
      types = types.map { |type| type.to_s.downcase }.uniq
      invalid = types - TRANSACTION_TYPES
      raise Api::Input::Invalid, "types must be any of #{TRANSACTION_TYPES.join(', ')}" if invalid.any?

      conditions = {
        "income" => "(entries.amount < 0 AND transactions.kind NOT IN (:transfer_kinds))",
        "expense" => "(entries.amount >= 0 AND transactions.kind NOT IN (:transfer_kinds))",
        "transfer" => "transactions.kind IN (:transfer_kinds)"
      }.values_at(*types)
      query.where(conditions.join(" OR "), transfer_kinds: Transaction::TRANSFER_KINDS)
    end

    def apply_search(query)
      search_term = "%#{params[:search]}%"

      query
        .left_joins(:merchant)
        .where(
          "entries.name ILIKE ? OR entries.notes ILIKE ? OR merchants.name ILIKE ?",
          search_term, search_term, search_term
        )
    end

    def transaction_params
      params.require(:transaction).permit(
        :date, :amount, :name, :description, :notes, :currency,
        :category_id, :merchant_id, :nature, :user_modified, :shared_expense, tag_ids: []
      )
    end

    # An API client can opt a transaction it creates or updates into the
    # same sync-protection a manual edit gets (Entry#protected_from_sync?) -
    # useful for a client that owns its own writes into an account also
    # linked to a bank-sync provider (Plaid/SimpleFin/etc.), so the next
    # sync only links its external_id to the entry instead of overwriting
    # the category/name the client already set.
    def user_modified_requested?
      ActiveModel::Type::Boolean.new.cast(transaction_params[:user_modified])
    end

    def account_id_param
      params.dig(:transaction, :account_id).presence
    end

    def entry_params_for_create
      entry_params = {
        name: transaction_params[:name] || transaction_params[:description],
        date: transaction_params[:date],
        amount: calculate_signed_amount,
        currency: transaction_params[:currency] || current_resource_owner.family.currency,
        notes: transaction_params[:notes],
        entryable_type: "Transaction",
        entryable_attributes: {
          category_id: transaction_params[:category_id],
          merchant_id: transaction_params[:merchant_id],
          shared_expense: shared_expense_param,
          tag_ids: transaction_params[:tag_ids] || []
        }.compact
      }
      if idempotency_key_requested?
        entry_params[:external_id] = idempotency_external_id
        entry_params[:source] = idempotency_source
      end

      entry_params.compact
    end

    def entry_params_for_update
      references = transaction_params.slice(:category_id, :merchant_id).select { |_, value| value.nil? || value.present? }
      references[:shared_expense] = shared_expense_param if transaction_params.key?(:shared_expense)
      entry_params = {
        name: transaction_params[:name] || transaction_params[:description],
        date: transaction_params[:date],
        notes: transaction_params[:notes],
        entryable_attributes: references.merge(id: @entry.entryable_id)
      }

      # Only update amount if provided
      if transaction_params[:amount].present?
        entry_params[:amount] = calculate_signed_amount
      end

      entry_params.compact
    end

    def shared_expense_param
      ActiveModel::Type::Boolean.new.cast(transaction_params[:shared_expense]) if transaction_params.key?(:shared_expense)
    end

    # Check if tag_ids was explicitly provided in the request.
    # This distinguishes between "user wants to update tags" vs "user didn't specify tags".
    def tags_provided?
      params[:transaction].key?(:tag_ids)
    end

    def split_financial_fields_changed?
      params.dig(:transaction, :amount).present? ||
        params.dig(:transaction, :date).present? ||
        params.dig(:transaction, :nature).present?
    end

    def idempotency_key_requested?
      idempotency_external_id.present?
    end

    def idempotency_external_id
      idempotency_param_value(:external_id)
    end

    def idempotency_source
      idempotency_source_param.presence || "api"
    end

    def idempotency_source_param
      idempotency_param_value(:source)
    end

    def idempotency_param_value(key)
      value = params.dig(:transaction, key)
      value.to_s.presence if value.is_a?(String) || value.is_a?(Numeric)
    end

    def existing_idempotent_entry(account)
      account.entries.find_by(
        external_id: idempotency_external_id,
        source: idempotency_source
      )
    end

    def render_existing_idempotent_entry(entry)
      unless entry.entryable.is_a?(Transaction)
        render json: {
          error: "validation_failed",
          message: "External ID already exists for a non-transaction entry",
          errors: [ "External ID already exists for a non-transaction entry" ]
        }, status: :unprocessable_entity
        return
      end

      @entry = entry
      @transaction = entry.transaction
      render :show, status: :ok
    end

    def calculate_signed_amount
      amount = Api::Input.decimal(transaction_params[:amount], name: "amount")
      nature = transaction_params[:nature]

      case nature&.downcase
      when "income", "inflow"
        -amount.abs  # Income is negative
      when "expense", "outflow"
        amount.abs   # Expense is positive
      else
        amount       # Use as provided
      end
    end

    def safe_page_param
      page = params[:page].to_i
      page > 0 ? page : 1
    end

    def safe_per_page_param
      per_page = params[:per_page].to_i
      case per_page
      when 1..100
        per_page
      else
        25  # Default
      end
    end
end
