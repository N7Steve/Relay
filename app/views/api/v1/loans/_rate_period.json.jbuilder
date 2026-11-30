# frozen_string_literal: true

# Takes period:. One rate period (tramo) as entered.

json.id period.id
json.starts_on period.starts_on.iso8601
json.rate_kind period.rate_kind
json.base_rate period.base_rate&.to_d&.to_s("F")
json.reference_index period.reference_index
json.reference_index_name period.reference_index && t("reference_rates.indexes.#{period.reference_index}", default: period.reference_index.to_s)
json.spread period.spread&.to_d&.to_s("F")
json.floor_rate period.floor_rate&.to_d&.to_s("F")
json.review_interval_months period.review_interval_months
json.applies_bonuses period.applies_bonuses
json.lender_name period.lender_name
