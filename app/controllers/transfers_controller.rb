class TransfersController < ApplicationController
  include StreamExtensions

  before_action :set_transfer, only: %i[show destroy update update_tags]
  before_action :set_accounts, only: %i[new create]
  before_action :set_new_transfer_form_options, only: %i[new create]

  helper_method :new_transfer_idempotency_key

  def new
    @transfer = Transfer.new
    apply_duplicate_attributes!
    @from_account_id ||= params[:from_account_id]
    @to_account_id ||= params[:to_account_id]
  end

  def show
    @categories = Current.family.categories.alphabetically_by_hierarchy
    @tags = Current.family.personal_tags_for(Current.user).alphabetically
  end

  def create
    # Validate user has write access to both accounts
    source_account = accessible_accounts.find(transfer_params[:from_account_id])
    destination_account = accessible_accounts.find(transfer_params[:to_account_id])
    @from_account_id = source_account.id
    @to_account_id = destination_account.id

    return unless require_account_permission!(source_account, redirect_path: transactions_path)
    return unless require_account_permission!(destination_account, redirect_path: transactions_path)
    if [ source_account, destination_account ].any? { |account| account.accountable.is_a?(Loan) && account.loan.contract_managed? }
      redirect_back_or_to transactions_path, alert: t("loans.contract.closed")
      return
    end

    @transfer = Transfer::Creator.new(
      family: Current.family,
      source_account_id: source_account.id,
      destination_account_id: destination_account.id,
      date: transfer_params[:date].present? ? Date.parse(transfer_params[:date]) : Date.current,
      amount: transfer_params[:amount].to_d,
      name: transfer_params[:name],
      exchange_rate: transfer_params[:exchange_rate].presence&.to_d,
      category_id: transfer_params[:category_id],
      source_fee_amount: transfer_params[:source_fee_amount],
      destination_fee_amount: transfer_params[:destination_fee_amount],
      tag_ids: transfer_params[:tag_ids],
      idempotency_key: submitted_idempotency_key
    ).create

    if @transfer.persisted?
      success_message = "Transfer created"
      respond_to do |format|
        format.html { redirect_back_or_to transactions_path, notice: success_message }
        format.turbo_stream { stream_redirect_back_or_to transactions_path, notice: success_message }
      end
    else
      @from_account_id = transfer_params[:from_account_id]
      render :new, status: :unprocessable_entity
    end
  rescue Money::ConversionError
    @transfer ||= Transfer.new
    @transfer.tag_ids = transfer_params[:tag_ids]
    @transfer.errors.add(:base, t(".exchange_rate_unavailable"))
    @from_account_id = transfer_params[:from_account_id]
    set_accounts
    render :new, status: :unprocessable_entity
  rescue ArgumentError
    @transfer ||= Transfer.new
    @transfer.tag_ids = transfer_params[:tag_ids]
    @transfer.errors.add(:date, t(".date_invalid"))
    @from_account_id = transfer_params[:from_account_id]
    set_accounts
    @tags = Current.family.personal_tags_for(Current.user).alphabetically
    render :new, status: :unprocessable_entity
  rescue Transfer::Creator::StaleIdempotencyKeyError
    @transfer ||= Transfer.new
    @transfer.tag_ids = transfer_params[:tag_ids]
    @transfer.errors.add(:base, t(".stale_form"))
    @from_account_id = transfer_params[:from_account_id]
    set_accounts
    @tags = Current.family.personal_tags_for(Current.user).alphabetically
    render :new, status: :unprocessable_entity
  end

  def update
    outflow_account = @transfer.outflow_transaction.entry.account
    inflow_account = @transfer.inflow_transaction.entry.account

    return unless require_account_permission!(outflow_account, redirect_path: transactions_url)
    return unless require_account_permission!(inflow_account, redirect_path: transactions_url)

    date_changed = false
    movements_changed = false
    @transfer.with_lock do
      update_transfer_status
      unless @transfer.destroyed?
        movements_changed = update_transfer_fees_and_amount
        update_transfer_details
        date_changed = update_transfer_date
      end
    end
    @transfer.sync_account_later if date_changed || movements_changed

    respond_to do |format|
      format.html { redirect_back_or_to transactions_url, notice: t(".success") }
      format.turbo_stream do
        if date_changed
          stream_redirect_to(request.referer.presence || transactions_url, notice: t(".success"))
        else
          render :update
        end
      end
    end
  rescue ActiveRecord::RecordInvalid => error
    respond_to do |format|
      format.html { redirect_back_or_to transactions_url, alert: error.record.errors.full_messages.to_sentence, status: :see_other }
      format.turbo_stream { stream_redirect_to(request.referer.presence || transactions_url, alert: error.record.errors.full_messages.to_sentence) }
    end
  end

  def reject_match
    writable_ids = transfer_transaction_ids(Current.family.accounts.writable_by(Current.user))
    matches = Transfer.pending.where(id: params[:id])
    transfer = matches.where(inflow_transaction_id: writable_ids)
      .or(matches.where(outflow_transaction_id: writable_ids)).first!

    transfer.with_lock do
      raise ActiveRecord::RecordNotFound unless transfer.dismissible_match?

      transfer.reject!
    end
    redirect_back_or_to transactions_url, notice: t("transfers.update.success")
  end

  def update_tags
    outflow_account = @transfer.outflow_transaction.entry.account
    inflow_account = @transfer.inflow_transaction.entry.account

    return unless require_account_permission!(outflow_account, :annotate, redirect_path: transactions_url)
    return unless require_account_permission!(inflow_account, :annotate, redirect_path: transactions_url)

    resolved_ids = Current.family.personal_tags_for(Current.user).where(id: Array(params[:tag_ids]).reject(&:blank?)).pluck(:id)

    Transfer.transaction do
      [ @transfer.outflow_transaction, @transfer.inflow_transaction ].each do |transaction|
        transaction.tag_ids = resolved_ids
        transaction.lock_attr!(:tag_ids)
      end
    end

    render json: { tag_ids: @transfer.outflow_transaction.reload.visible_tag_ids }
  end

  def destroy
    outflow_entry = @transfer.outflow_transaction.entry
    inflow_entry = @transfer.inflow_transaction.entry
    outflow_account = outflow_entry.account
    inflow_account = inflow_entry.account

    return unless require_account_permission!(outflow_account, redirect_path: transactions_url)
    return unless require_account_permission!(inflow_account, redirect_path: transactions_url)

    Transfer.transaction do
      @transfer.destroy!
      outflow_entry.destroy!
      inflow_entry.destroy!
    end

    outflow_account.sync_later
    inflow_account.sync_later

    redirect_back_or_to transactions_url, notice: t(".success")
  end

  private
    def set_transfer
      accessible_ids = transfer_transaction_ids(Current.user.reachable_accounts)
      @transfer = Transfer.where(inflow_transaction_id: accessible_ids, outflow_transaction_id: accessible_ids).find(params[:id])
    end

    def transfer_transaction_ids(accounts)
      Current.family.entries.where(account_id: accounts.select(:id), entryable_type: "Transaction").select(:entryable_id)
    end

    def transfer_params
      params.require(:transfer).permit(
        :from_account_id, :to_account_id, :amount, :date, :name, :excluded,
        :exchange_rate, :category_id, :source_fee_amount, :destination_fee_amount,
        tag_ids: []
      )
    end

    # Anti-double-submit token: a random UUID rendered fresh on every "new
    # transfer" form load, echoed back on submit, only ever trusted to look
    # like something we could have generated (see
    # Transfer::Creator#find_existing_transfer for how it's used to
    # de-duplicate).
    UUID_FORMAT = /\A[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z/i
    private_constant :UUID_FORMAT

    def submitted_idempotency_key
      key = params.dig(:transfer, :idempotency_key)
      key if key.is_a?(String) && key.match?(UUID_FORMAT)
    end

    def new_transfer_idempotency_key
      @new_transfer_idempotency_key ||= submitted_idempotency_key || SecureRandom.uuid
    end

    def set_accounts
      @accounts = accessible_accounts
        .active
        .not_archived
        .where.not(id: Account.contract_managed_loans.select(:id))
        .alphabetically
        .includes(
          :account_providers,
          :accountable,
          logo_attachment: :blob
        )
    end

    def set_new_transfer_form_options
      @categories = Current.family.categories.alphabetically_by_hierarchy.to_a
      @tags = Current.family.personal_tags_for(Current.user).alphabetically.to_a
    end

    def duplicate_source
      return @duplicate_source if defined?(@duplicate_source)
      return @duplicate_source = nil if params[:duplicate_transfer_id].blank?

      accessible_transaction_ids = Current.family.transactions
        .joins(entry: :account)
        .merge(Account.accessible_by(Current.user))
        .select(:id)

      @duplicate_source = Transfer
        .where(inflow_transaction_id: accessible_transaction_ids)
        .where(outflow_transaction_id: accessible_transaction_ids)
        .find_by(id: params[:duplicate_transfer_id])
    end

    def apply_duplicate_attributes!
      return unless duplicate_source

      @from_account_id = duplicate_source.from_account.id
      @to_account_id = duplicate_source.to_account.id
      @transfer.assign_attributes(
        amount: duplicate_source.outflow_transaction.entry.amount.abs,
        name: duplicate_source.name,
        category_id: duplicate_source.outflow_transaction.category_id,
        tag_ids: duplicate_source.outflow_transaction.visible_tag_ids
      )
    end

    def transfer_update_params
      params.require(:transfer).permit(
        :notes, :status, :category_id, :name, :amount, :date,
        :source_fee_amount, :destination_fee_amount, :household_adjustment,
        :outflow_household_adjustment, :inflow_household_adjustment
      )
    end

    def update_transfer_status
      if transfer_update_params[:status] == "rejected"
        @transfer.reject!
      elsif transfer_update_params[:status] == "confirmed"
        @transfer.confirm!
      end
    end

    def update_transfer_details
      if transfer_update_params.keys.any? { |key| key.end_with?("household_adjustment") }
        @transfer.household_adjustments.each do |field, movement|
          movement.update!(household_adjustment: transfer_update_params[field]) if transfer_update_params.key?(field)
        end
      end
      if @transfer.categorizable? && transfer_update_params.key?(:category_id)
        @transfer.outflow_transaction.update!(category_id: transfer_update_params[:category_id])
        @transfer.inflow_transaction.update!(category_id: transfer_update_params[:category_id])
      end
      @transfer.update!(notes: transfer_update_params[:notes]) if transfer_update_params.key?(:notes)

      if @transfer.categorizable? && transfer_update_params.key?(:name)
        new_name = transfer_update_params[:name].presence
        if new_name
          @transfer.outflow_transaction.entry.update!(name: new_name, user_modified: true)
          @transfer.inflow_transaction.entry.update!(name: new_name, user_modified: true)
        end
      end
    end

    def update_transfer_date
      return false unless transfer_update_params.key?(:date)

      date = Date.iso8601(transfer_update_params[:date].to_s)
      @transfer.reschedule!(date)
    rescue Date::Error
      @transfer.errors.add(:date, :invalid)
      raise ActiveRecord::RecordInvalid.new(@transfer)
    end

    def update_transfer_fees_and_amount
      new_amount = transfer_update_params[:amount]
      new_source_fee = transfer_update_params[:source_fee_amount]
      new_destination_fee = transfer_update_params[:destination_fee_amount]

      current_source_fee = @transfer.derived_source_fee_amount
      current_destination_fee = @transfer.derived_destination_fee_amount
      source_fee_changed = new_source_fee.present? && new_source_fee.to_d != current_source_fee
      dest_fee_changed = new_destination_fee.present? && new_destination_fee.to_d != current_destination_fee
      amount_changed = new_amount.present? && @transfer.from_account.currency == @transfer.to_account.currency &&
        new_amount.to_d != @transfer.outflow_transaction.entry.amount

      return unless amount_changed || source_fee_changed || dest_fee_changed

      if amount_changed
        amount = new_amount.to_d
        @transfer.amount = amount
        @transfer.outflow_transaction.entry.update!(amount: amount, user_modified: true)
        @transfer.inflow_transaction.entry.update!(amount: -amount, user_modified: true)
      end

      if source_fee_changed
        update_fee_transaction(
          account: @transfer.from_account,
          old_fee: current_source_fee,
          new_fee: new_source_fee.to_d,
          name: "Transfer fee — #{@transfer.name}"
        )
      end

      if dest_fee_changed
        update_fee_transaction(
          account: @transfer.to_account,
          old_fee: current_destination_fee,
          new_fee: new_destination_fee.to_d,
          name: "Transfer fee — #{@transfer.name}"
        )
      end

      @transfer.save!
      true
    end

    def update_fee_transaction(account:, old_fee:, new_fee:, name:)
      if old_fee > 0 && new_fee > 0
        fee_tx = @transfer.fee_transactions.find { |t| t.entry.account_id == account.id }
        if fee_tx
          fee_tx.entry.update!(amount: new_fee)
        end
      elsif old_fee > 0 && new_fee == 0
        fee_tx = @transfer.fee_transactions.find { |t| t.entry.account_id == account.id }
        fee_tx&.destroy!
      elsif old_fee == 0 && new_fee > 0
        fee_category = account.family.categories.find_or_create_by!(name: I18n.t("models.category.defaults.fees"))
        fee_tx = Transaction.new(
          kind: "standard",
          category: fee_category,
          entry: account.entries.build(
            amount: new_fee,
            currency: account.currency,
            date: @transfer.date,
            name: name,
          )
        )
        fee_tx.save!
        @transfer.fee_transactions << fee_tx
      end
    end
end
