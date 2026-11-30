# frozen_string_literal: true

# Household accounts through the shared API/MCP adapter. Membership divides
# costs only; every lookup still goes through the actor's account permissions.
module Api::HouseholdOperations
  def get_household(args)
    household_json(account(args.fetch("account_id")))
  end

  def set_household_members(args)
    record = account(args.fetch("account_id"), :write)
    eligible = household_eligible_users(record).map(&:id)
    rows = args.fetch("members").map { |row| { user_id: row.fetch("user_id"), share_weight: row.fetch("share_weight", 1) } }
    invalid!("members contains unavailable users") unless rows.all? { |row| eligible.include?(row[:user_id]) }
    record.replace_household_members!(rows)
    household_json(record.reload)
  rescue ArgumentError => error
    invalid!(error.message)
  end

  def get_household_report(args)
    household_account(args.fetch("account_id")).household_report(period: report_period(args)).as_json
  end

  def list_household_contributions(args)
    record = household_account(args.fetch("account_id"))
    scope = record.household_contributions.chronological.includes(:contributor, inflow_transaction: :entry)
    scope = scope.where(contributor_id: args["contributor_id"]) if args["contributor_id"]
    scope = scope.where(purpose: args["purpose"]) if args["purpose"]
    scope = scope.where("entries.date >= ?", date(args["start_date"])) if args["start_date"]
    scope = scope.where("entries.date <= ?", date(args["end_date"])) if args["end_date"]
    paginate(scope, args) { |row| household_contribution_json(row) }
  end

  def list_household_contribution_candidates(args)
    record = household_account(args.fetch("account_id"))
    scope = HouseholdContribution.candidates_for(record)
    scope = scope.where("entries.date >= ?", date(args["start_date"])) if args["start_date"]
    scope = scope.where("entries.date <= ?", date(args["end_date"])) if args["end_date"]
    paginate(scope.order(date: :desc, id: :asc), args) do |entry|
      entry_json(entry).merge("suggested_contributor_id" => HouseholdContribution.suggested_contributor(entry)&.id,
        "is_transfer" => entry.transaction.paired_transfer.present?)
    end
  end

  def record_household_contribution(args)
    entry = transaction_entry(args.fetch("transaction_id"), :write)
    record = household_account(entry.account_id)
    contributor = record.household_members.find_by(user_id: args.fetch("contributor_id"))&.user
    invalid!("contributor_id must be a household member") unless contributor
    contribution = record.household_contributions.find_or_initialize_by(inflow_transaction_id: entry.entryable_id)
    contribution.contributor = contributor
    contribution.purpose = args["purpose"] if args.key?("purpose")
    contribution.notes = args["notes"] if args.key?("notes")
    if args.key?("funded_transaction_id")
      funded = args["funded_transaction_id"] && transaction_entry(args["funded_transaction_id"], :read)
      invalid!("funded_transaction_id must be an outflow of the same account") if funded && funded.account_id != record.id
      contribution.funded_transaction = funded&.transaction
    end
    invalid!(contribution.errors.full_messages.to_sentence) unless contribution.save
    contribution.legs.each { |transaction| transaction.entry.sync_account_later }
    household_contribution_json(contribution.reload)
  end

  def delete_household_contribution(args)
    entry = transaction_entry(args.fetch("transaction_id"), :write)
    household_account(entry.account_id).household_contributions.find_by!(inflow_transaction_id: entry.entryable_id).destroy!
    { deleted: true, movements_deleted: false }
  end

  def set_transaction_household_split(args)
    entry = transaction_entry(args.fetch("transaction_id"), :write)
    household_account(entry.account_id)
    transaction = entry.transaction
    invalid!(transaction.errors.full_messages.to_sentence) unless transaction.update(household_user_ids: args.fetch("user_ids"))
    entry_json(entry.reload)
  end

  private
    def household_account(id)
      record = account(id)
      invalid!("Account is not a household account") unless record.household?
      record
    end

    def household_eligible_users(record)
      family.users.where(id: [ record.owner_id, *record.account_shares.pluck(:user_id) ].compact).order(:created_at, :id).to_a
    end

    def household_json(record)
      sample = HouseholdContribution.new(account: record)
      { account_id: record.id, account_name: record.name, currency: record.currency, household: record.household?,
        members: record.household_members.includes(:user).map do |member|
          { user_id: member.user_id, name: member.user.display_name, share_weight: member.share_weight }
        end,
        eligible_users: household_eligible_users(record).map { |candidate| { user_id: candidate.id, name: candidate.display_name } },
        contribution_name: sample.normalized_name, contribution_marker: I18n.t("households.contribution_marker", locale: record.family.locale),
        capabilities: access.account_capabilities(record) }
    end

    def household_contribution_json(row)
      transfer = row.transfer
      source = transfer&.from_account
      transfer = nil unless source && access.allowed?(source, :read)
      { id: row.id, account_id: row.account_id, transaction_id: row.inflow_transaction_id, contributor_id: row.contributor_id,
        contributor_name: row.contributor.display_name, purpose: row.purpose, notes: row.notes,
        funded_transaction_id: row.funded_transaction_id, date: row.date.iso8601,
        amount: row.amount_money.amount.to_d.to_s("F"), currency: row.entry.currency,
        transfer_id: transfer&.id, source_transaction_id: transfer&.outflow_transaction_id,
        source_account_id: transfer&.from_account&.id }
    end
end
