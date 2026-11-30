# frozen_string_literal: true

# Takes bonus:, balance:. One bonus; savings are a year of it on `balance`.

json.id bonus.id
json.name bonus.name
json.kind bonus.kind
json.points bonus.points.to_d.to_s("F")
json.active bonus.active?
json.annual_cost bonus.annual_cost_money&.as_json
json.annual_saving bonus.annual_saving_on(balance).as_json
json.annual_net bonus.annual_net_on(balance)&.as_json
