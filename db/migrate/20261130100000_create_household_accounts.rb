# A shared household account (for example the common mortgage account) knows
# who shares it and how each movement is divided. Contributions into it are
# recorded explicitly so reports can tell funding apart from spending.
class CreateHouseholdAccounts < ActiveRecord::Migration[8.1]
  def change
    create_table :household_members, id: :uuid do |t|
      t.references :account, type: :uuid, null: false, foreign_key: { on_delete: :cascade }
      t.references :user, type: :uuid, null: false, foreign_key: { on_delete: :cascade }
      t.integer :share_weight, null: false, default: 1
      t.timestamps
    end
    add_index :household_members, %i[account_id user_id], unique: true
    add_check_constraint :household_members, "share_weight > 0", name: "household_members_share_weight_positive"

    create_table :household_contributions, id: :uuid do |t|
      t.references :account, type: :uuid, null: false, foreign_key: { on_delete: :cascade }
      t.references :inflow_transaction, type: :uuid, null: false, foreign_key: { to_table: :transactions, on_delete: :cascade }, index: { unique: true }
      t.references :contributor, type: :uuid, null: false, foreign_key: { to_table: :users, on_delete: :cascade }
      t.references :funded_transaction, type: :uuid, foreign_key: { to_table: :transactions, on_delete: :nullify }
      t.string :purpose, null: false, default: "common"
      t.text :notes
      t.timestamps
    end
    add_check_constraint :household_contributions, "purpose IN ('common', 'specific')", name: "household_contributions_purpose"

    # NULL: the movement is divided among every member by weight.
    add_column :transactions, :household_user_ids, :uuid, array: true
  end
end
