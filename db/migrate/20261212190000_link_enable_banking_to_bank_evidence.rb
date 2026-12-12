# Links Enable Banking accounts directly to bank evidence sources instead of
# Relay's ledger accounts (AccountProvider). Deleting or disconnecting the
# Enable Banking account nullifies the reference and preserves all evidence.
#
# Existing Enable Banking AccountProvider links are converted idempotently:
# - the Relay account retains reverse_balance_history = true so balance
#   calculations never change;
# - any holdings referencing that provider link are detached as local data;
# - a BankEvidence::Source is attached to the account and EnableBankingAccount;
# - the AccountProvider row is removed so Enable Banking never writes to the ledger.
class LinkEnableBankingToBankEvidence < ActiveRecord::Migration[8.1]
  def up
    add_reference :bank_evidence_sources, :enable_banking_account,
      type: :uuid,
      foreign_key: { on_delete: :nullify },
      index: { unique: true }

    migrate_existing_enable_banking_links!
  end

  def down
    remove_reference :bank_evidence_sources, :enable_banking_account,
      type: :uuid,
      foreign_key: true
  end

  private
    def migrate_existing_enable_banking_links!
      rows = select_all(<<~SQL.squish)
        SELECT ap.id AS account_provider_id,
               ap.account_id,
               ap.provider_id AS enable_banking_account_id,
               a.family_id,
               a.owner_id,
               a.name AS account_name,
               a.currency AS account_currency,
               a.institution_name AS account_institution_name,
               eba.name AS eba_name,
               eba.iban AS eba_iban,
               eba.currency AS eba_currency,
               ebi.aspsp_name AS aspsp_name
        FROM account_providers ap
        INNER JOIN accounts a ON a.id = ap.account_id
        INNER JOIN enable_banking_accounts eba ON eba.id = ap.provider_id
        INNER JOIN enable_banking_items ebi ON ebi.id = eba.enable_banking_item_id
        WHERE ap.provider_type = 'EnableBankingAccount'
      SQL

      now = connection.quoted_date(Time.current)

      rows.each do |row|
        ap_id = quote(row["account_provider_id"])
        account_id = quote(row["account_id"])
        eba_id = quote(row["enable_banking_account_id"])

        # Preserve reverse balance calculation strategy for previously linked accounts
        execute("UPDATE accounts SET reverse_balance_history = TRUE WHERE id = #{account_id}")

        # Detach any holdings referencing the retired Enable Banking AccountProvider link
        execute("UPDATE holdings SET account_provider_id = NULL WHERE account_provider_id = #{ap_id}")

        # Skip linking if this EnableBankingAccount is already attached to a source
        already_attached = select_value(
          "SELECT id FROM bank_evidence_sources WHERE enable_banking_account_id = #{eba_id} LIMIT 1"
        )

        unless already_attached
          existing_source_id = select_value(
            "SELECT id FROM bank_evidence_sources WHERE account_id = #{account_id} LIMIT 1"
          )

          if existing_source_id
            execute(<<~SQL.squish)
              UPDATE bank_evidence_sources
              SET enable_banking_account_id = #{eba_id}, updated_at = #{quote(now)}
              WHERE id = #{quote(existing_source_id)} AND enable_banking_account_id IS NULL
            SQL
          else
            name = (row["eba_name"].presence || row["account_name"].presence || "Enable Banking").to_s.squish.slice(0, 120)
            institution = (row["aspsp_name"].presence || row["account_institution_name"]).to_s.squish.presence&.slice(0, 120)
            identifier = row["eba_iban"].to_s.squish.presence&.slice(0, 64)
            currency = (row["eba_currency"].presence || row["account_currency"].presence || "EUR").to_s.strip.upcase

            execute(<<~SQL.squish)
              INSERT INTO bank_evidence_sources (
                id, family_id, account_id, owner_id, enable_banking_account_id,
                name, institution_name, account_identifier, currency,
                archived, created_at, updated_at
              ) VALUES (
                #{quote(SecureRandom.uuid)},
                #{quote(row['family_id'])},
                #{account_id},
                #{quote(row['owner_id'])},
                #{eba_id},
                #{quote(name)},
                #{quote(institution)},
                #{quote(identifier)},
                #{quote(currency)},
                FALSE,
                #{quote(now)},
                #{quote(now)}
              )
            SQL
          end
        end

        execute("DELETE FROM account_providers WHERE id = #{ap_id}")
      end
    end
end
