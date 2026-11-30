# frozen_string_literal: true

json.partial! "api/v1/loans/rate_bonus", bonus: @rate_bonus, balance: @account.balance.to_d.abs
