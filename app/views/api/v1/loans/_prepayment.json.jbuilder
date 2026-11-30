# frozen_string_literal: true

# Takes prepayment:. One extra repayment and whether its money reached the loan.

json.id prepayment.id
json.paid_on prepayment.paid_on.iso8601
json.amount prepayment.amount_money.as_json
json.fee prepayment.fee_money.as_json
json.mode prepayment.mode
json.notes prepayment.notes
json.linked prepayment.matching_entry.present?
