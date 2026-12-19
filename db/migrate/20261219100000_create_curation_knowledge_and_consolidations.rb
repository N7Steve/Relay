# Supervised curation: each user's semantic knowledge for agents, user-declared
# consolidation points and review baselines per account, and the verification
# an agent records on its MCP proposal. None of these depends on bank
# evidence or on a bank connection.
class CreateCurationKnowledgeAndConsolidations < ActiveRecord::Migration[8.1]
  def change
    create_table :knowledge_entries, id: :uuid do |t|
      t.references :family, type: :uuid, null: false, foreign_key: { on_delete: :cascade }
      # Knowledge belongs to one user: only that user (and agents acting as
      # them) read and change it. Global means every account of that user.
      t.references :user, type: :uuid, null: false, foreign_key: { on_delete: :cascade }, index: false
      # Null: applies to all of the owner's accounts. Otherwise only to this one.
      t.references :account, type: :uuid, foreign_key: { on_delete: :cascade }
      t.string :title, null: false
      t.text :body, null: false
      t.text :examples
      t.string :concepts, array: true, null: false, default: []
      t.string :topic, null: false, default: "other"
      t.string :status, null: false, default: "hypothesis"
      t.datetime :validated_at
      t.string :last_channel, null: false, default: "web"
      t.integer :lock_version, null: false, default: 0
      t.timestamps
    end
    add_index :knowledge_entries, %i[user_id account_id]
    add_index :knowledge_entries, :concepts, using: :gin
    add_check_constraint :knowledge_entries, "status IN ('validated', 'hypothesis')", name: "knowledge_entries_status"
    add_check_constraint :knowledge_entries,
      "topic IN ('identification', 'classification', 'grouping', 'refunds', 'transfers', 'balances', 'other')",
      name: "knowledge_entries_topic"
    add_check_constraint :knowledge_entries, "last_channel IN ('web', 'api', 'mcp', 'system')", name: "knowledge_entries_channel"

    create_table :account_consolidations, id: :uuid do |t|
      t.references :account, type: :uuid, null: false, foreign_key: { on_delete: :cascade }, index: false
      # Inclusive cutoff: every movement dated on or before it is consolidated.
      t.date :as_of, null: false
      t.decimal :balance, precision: 19, scale: 4, null: false
      t.string :currency, null: false
      t.string :balance_source, null: false, default: "manual"
      t.text :notes
      # First date of the snapshot; null means the whole history.
      t.date :window_start
      t.jsonb :snapshot, null: false, default: []
      t.integer :entries_count, null: false, default: 0
      t.references :created_by, type: :uuid, foreign_key: { to_table: :users, on_delete: :nullify }
      t.string :channel, null: false, default: "web"
      t.timestamps
    end
    add_index :account_consolidations, %i[account_id as_of created_at]
    add_check_constraint :account_consolidations,
      "balance_source IN ('manual', 'statement', 'bank_api', 'screenshot', 'bank_evidence', 'other')",
      name: "account_consolidations_balance_source"
    add_check_constraint :account_consolidations, "channel IN ('web', 'api', 'mcp', 'system')", name: "account_consolidations_channel"

    create_table :account_review_points, id: :uuid do |t|
      t.references :account, type: :uuid, null: false, foreign_key: { on_delete: :cascade }, index: false
      t.date :window_start, null: false
      t.date :window_end, null: false
      t.jsonb :snapshot, null: false, default: []
      t.integer :entries_count, null: false, default: 0
      t.text :notes
      t.references :created_by, type: :uuid, foreign_key: { to_table: :users, on_delete: :nullify }
      t.string :channel, null: false, default: "web"
      t.timestamps
    end
    add_index :account_review_points, %i[account_id created_at]
    add_check_constraint :account_review_points, "channel IN ('web', 'api', 'mcp', 'system')", name: "account_review_points_channel"

    # The balance verification an agent ran on this proposal, and the ledger
    # state it started from. Approval refuses to apply over a changed state.
    add_column :mcp_change_sets, :verification, :jsonb
  end
end
