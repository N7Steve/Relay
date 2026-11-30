# frozen_string_literal: true

json.partial! "account", account: @account
json.details do
  json.partial! "details", account: @account
end
