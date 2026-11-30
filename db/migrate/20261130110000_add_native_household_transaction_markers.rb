class AddNativeHouseholdTransactionMarkers < ActiveRecord::Migration[8.1]
  def up
    add_column :transactions, :household_adjustment, :boolean, default: false, null: false

    contribution_legs = <<~SQL
      SELECT inflow_transaction_id FROM household_contributions
      UNION
      SELECT transfers.outflow_transaction_id
      FROM transfers
      INNER JOIN household_contributions
        ON household_contributions.inflow_transaction_id = transfers.inflow_transaction_id
    SQL

    execute <<~SQL
      UPDATE transactions SET category_id = NULL
      WHERE category_id IS NOT NULL AND id IN (#{contribution_legs})
    SQL

    execute <<~SQL
      DELETE FROM taggings
      USING tags
      WHERE taggings.tag_id = tags.id AND taggings.taggable_type = 'Transaction'
        AND tags.name IN ('Aportación al hogar', 'Household contribution')
        AND taggings.taggable_id IN (#{contribution_legs})
    SQL
  end

  def down
    raise ActiveRecord::IrreversibleMigration
  end
end
