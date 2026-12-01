class Rule::Registry::TransactionResource < Rule::Registry
  CONDITION_FILTER_CLASSES = [
    Rule::ConditionFilter::TransactionName,
    Rule::ConditionFilter::TransactionAmount,
    Rule::ConditionFilter::TransactionType,
    Rule::ConditionFilter::TransactionMerchant,
    Rule::ConditionFilter::TransactionCategory,
    Rule::ConditionFilter::TransactionTag,
    Rule::ConditionFilter::TransactionDetails,
    Rule::ConditionFilter::TransactionNotes,
    Rule::ConditionFilter::TransactionAccount
  ].freeze

  def self.condition_filter_keys
    CONDITION_FILTER_CLASSES.map(&:key)
  end

  def resource_scope
    family.transactions.visible.with_entry.merge(Entry.excluding_split_parents).where(entry: { date: rule.effective_date.. })
      .where.not(kind: Loan::InterestLedger::KIND)
      .where.not(entry: { account_id: Account.contract_managed_loans.select(:id) })
      .where.not(id: Transaction.loan_contract_payment_legs.select(:id))
  end

  def condition_filters
    CONDITION_FILTER_CLASSES.map { |filter_class| filter_class.new(rule) }
  end

  def action_executors
    enabled_executors = [
      Rule::ActionExecutor::SetTransactionCategory.new(rule),
      Rule::ActionExecutor::SetTransactionTags.new(rule),
      Rule::ActionExecutor::SetTransactionMerchant.new(rule),
      Rule::ActionExecutor::SetTransactionName.new(rule),
      Rule::ActionExecutor::SetInvestmentActivityLabel.new(rule),
      Rule::ActionExecutor::ExcludeTransaction.new(rule),
      Rule::ActionExecutor::SetAsTransferOrPayment.new(rule),
      Rule::ActionExecutor::SendEmailNotification.new(rule)
    ]

    if existing_action?("auto_categorize")
      enabled_executors << Rule::ActionExecutor::AutoCategorize.new(rule)
    end

    if existing_action?("auto_detect_merchants")
      enabled_executors << Rule::ActionExecutor::AutoDetectMerchants.new(rule)
    end

    enabled_executors
  end

  private
    def existing_action?(action_type)
      rule.actions.any? { |action| action.action_type == action_type }
    end
end
