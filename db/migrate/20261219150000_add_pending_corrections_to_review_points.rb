# Review points keep the user's corrections until an agent has learned from
# them: when a newer point supersedes one, the ledger as it stood then is kept
# as corrections_snapshot, and reviewed_at records when the corrections were
# analyzed. MCP proposals remember, while they apply, the curation state of
# the accounts they may touch so Relay can capture review points itself.
class AddPendingCorrectionsToReviewPoints < ActiveRecord::Migration[8.1]
  def change
    change_table :account_review_points, bulk: true do |t|
      t.jsonb :corrections_snapshot
      t.integer :corrections_count
      t.datetime :superseded_at
      t.datetime :reviewed_at
    end
    add_column :mcp_change_sets, :curation_baseline, :jsonb

    # Earlier points were superseded by the next one and, under the previous
    # flow, closed after their corrections were reviewed.
    reversible do |direction|
      direction.up do
        execute <<~SQL.squish
          UPDATE account_review_points AS points
          SET superseded_at = later.created_at, reviewed_at = later.created_at
          FROM (
            SELECT id, LEAD(created_at) OVER (PARTITION BY account_id ORDER BY created_at, id) AS created_at
            FROM account_review_points
          ) AS later
          WHERE later.id = points.id AND later.created_at IS NOT NULL
        SQL
      end
    end
  end
end
