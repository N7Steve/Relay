# frozen_string_literal: true

json.show_family_accounts @user.show_family_accounts?

json.members @members do |member|
  json.id member.id
  json.name member.display_name
  json.role member.role
  json.accounts @accounts_by_owner_id.fetch(member.id, []) do |account|
    json.partial! "api/v1/accounts/account", account: account
  end
end

json.unowned_accounts @accounts_by_owner_id.fetch(nil, []) do |account|
  json.partial! "api/v1/accounts/account", account: account
end
