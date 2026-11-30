# frozen_string_literal: true

# Demo family for developing Relay web (web/) against the local Docker app.
# Development only: refuses to run anywhere else.
#
#   .\bin\app-docker.ps1 seed-web        (or: bin/rails runner script/dev/relay_web_seed.rb)
#
# Sign in at http://localhost:4200 (ng serve) or http://localhost:3002 with
#   demo@relay.local / RelayDemo2026!
# Re-running replaces the demo family; other local data is untouched.

abort "relay_web_seed only runs in development" unless Rails.env.development?
database = ActiveRecord::Base.connection_db_config.database.to_s
abort "Unexpected database #{database}; expected the local development database" unless database.match?(/relay_(local|development)/)

PASSWORD = "RelayDemo2026!"
EMAILS = %w[demo@relay.local daniel@relay.local maria@relay.local].freeze
TODAY = Date.current
START = TODAY - 8.months
srand(20261130)

ActiveRecord::Base.transaction do
  if (previous = User.find_by(email: EMAILS.first)&.family)
    puts "Replacing the previous demo family..."
    previous.destroy!
  end
end

family = Family.create!(name: "Familia Demo", currency: "EUR", locale: "es", country: "ES",
  timezone: "Europe/Madrid", date_format: "%d-%m-%Y", default_account_sharing: "private")
users = {
  steve: family.users.create!(email: EMAILS[0], password: PASSWORD, first_name: "Esteban", last_name: "Demo",
    role: :super_admin, onboarded_at: Time.current, locale: "es", theme: "dark"),
  daniel: family.users.create!(email: EMAILS[1], password: PASSWORD, first_name: "Daniel", last_name: "Fernandez",
    role: :member, onboarded_at: Time.current, locale: "es"),
  maria: family.users.create!(email: EMAILS[2], password: PASSWORD, first_name: "Maria", last_name: "De Melo Dominguez",
    role: :member, onboarded_at: Time.current, locale: "es")
}
Current.session = users[:steve].sessions.create!

I18n.with_locale(:es) { family.categories.bootstrap! }
categories = Category::DEFAULT_CATEGORY_TRANSLATION_KEYS.to_h do |key|
  [ key.to_sym, family.categories.find_by(name: I18n.t("models.category.defaults.#{key}", locale: :es)) ]
end
category = ->(key) { categories.fetch(key) }

merchants = %w[Mercadona Carrefour Lidl Repsol Amazon Netflix Spotify Iberdrola Movistar Renfe Zara IKEA
  Glovo Cabify Decathlon Fnac].to_h do |name|
  [ name, FamilyMerchant.create!(family: family, name: name, color: Category::COLORS.sample) ]
end
tags = {
  vacaciones: family.tags.create!(name: "Vacaciones", color: "#e99537"),
  trabajo: family.tags.create!(name: "Trabajo", color: "#4da568"),
  reembolsable: family.tags.create!(name: "Reembolsable", color: "#6471eb")
}

def account!(family, owner, name, accountable, balance, institution: nil, domain: nil, opening: nil)
  Account.create_and_sync({
    family: family, owner: owner, name: name, balance: balance, currency: "EUR",
    accountable: accountable, institution_name: institution, institution_domain: domain
  }, skip_initial_sync: true, opening_balance_date: START).tap do |account|
    account.update!(balance: opening) if opening
  end
end

def tx!(account, date, name, amount, category: nil, merchant: nil, tags: [], notes: nil)
  account.entries.create!(name: name, date: date, amount: amount, currency: "EUR", notes: notes,
    entryable: Transaction.new(category: category, merchant: merchant, tags: tags))
end

def transfer!(from, to, date, amount, name: nil)
  outflow = Transaction.create!(kind: "funds_movement")
  inflow = Transaction.create!(kind: "funds_movement")
  Transfer.create!(outflow_transaction: outflow, inflow_transaction: inflow, amount: amount, status: "confirmed")
  from.entries.create!(name: name || "Transferencia a #{to.name}", date: date, amount: amount, currency: "EUR", entryable: outflow)
  to.entries.create!(name: name || "Transferencia desde #{from.name}", date: date, amount: -amount, currency: "EUR", entryable: inflow)
end

def valuation!(account, date, amount)
  account.entries.create!(name: "Valoración", date: date, amount: amount, currency: "EUR",
    entryable: Valuation.new(kind: "reconciliation"))
end

steve = users[:steve]
nomina = account!(family, steve, "Bankinter Nomina", Depository.new(subtype: "payroll"), 6_200, institution: "Bankinter", domain: "bankinter.com")
hogar = account!(family, steve, "Bankinter Hipoteca", Depository.new(subtype: "mortgage"), 900, institution: "Bankinter", domain: "bankinter.com")
myinvestor = account!(family, steve, "MyInvestor", Depository.new(subtype: "investment"), 50, institution: "MyInvestor", domain: "myinvestor.es")
tarjeta = account!(family, steve, "Visa Bankinter", CreditCard.new, 0, institution: "Bankinter", domain: "bankinter.com")
robo = account!(family, steve, "Bankinter Roboadvisor", Investment.new(subtype: "brokerage"), 6_800, institution: "Bankinter", domain: "bankinter.com")
ahorro = account!(family, steve, "MyInvestor Ahorro", Investment.new(subtype: "brokerage"), 11_900, institution: "MyInvestor", domain: "myinvestor.es")
orange = account!(family, steve, "MyInvestor Orange", Investment.new(subtype: "brokerage"), 22_100, institution: "MyInvestor", domain: "myinvestor.es")
hipoteca = account!(family, steve, "Hipoteca", Loan.new(subtype: "mortgage", rate_type: "fixed", interest_rate: 2.45, term_months: 300,
  interest_accrual: "monthly"), 158_400, institution: "Bankinter", domain: "bankinter.com")
coche = account!(family, steve, "Coche", Vehicle.new, 14_500)

# Monthly life on the payroll account and the card.
month = START.beginning_of_month.next_month
while month <= TODAY
  payday = month + 27.days
  tx!(nomina, payday, "Nómina Empresa SA", -2_850 - rand(0..120), category: category.(:income)) if payday <= TODAY
  { 1 => [ "Iberdrola", 62..118, :utilities ], 3 => [ "Movistar", 45..45, :utilities ], 5 => [ "Netflix", 13..13, :subscriptions ],
    6 => [ "Spotify", 11..11, :subscriptions ] }.each do |day, (merchant, range, cat)|
    date = month + day.days
    next if date > TODAY
    tx!(nomina, date, merchant, rand(range).to_f + rand.round(2), category: category.(cat), merchant: merchants[merchant])
  end
  transfer!(nomina, hogar, month + 2.days, 650, name: "Aportación hogar") if month + 2.days <= TODAY
  transfer!(nomina, myinvestor, month + 10.days, 300) if month + 10.days <= TODAY
  # Mortgage instalment paid from the shared household account.
  if month + 4.days <= TODAY
    transfer!(hogar, hipoteca, month + 4.days, 812.37, name: "Cuota hipoteca")
  end
  (0..27).step(3).each do |offset|
    date = month + offset.days
    break if date > TODAY
    store = %w[Mercadona Carrefour Lidl].sample
    tx!(tarjeta, date, store, rand(18..95) + rand.round(2), category: category.(:groceries), merchant: merchants[store])
  end
  (1..27).step(5).each do |offset|
    date = month + offset.days
    break if date > TODAY
    choice = [ [ "Glovo", :food_and_drink, nil ], [ "Repsol", :transportation, nil ], [ "Amazon", :shopping, nil ],
      [ "Cabify", :transportation, :trabajo ], [ "Zara", :shopping, nil ], [ "Renfe", :travel, :vacaciones ] ].sample
    tx!(tarjeta, date, choice[0], rand(9..140) + rand.round(2), category: category.(choice[1]),
      merchant: merchants[choice[0]], tags: Array(tags[choice[2]]).compact)
  end
  if month + 20.days <= TODAY
    card_total = tarjeta.entries.where(date: month..(month + 19.days)).sum(:amount).round(2)
    transfer!(nomina, tarjeta, month + 20.days, card_total, name: "Liquidación tarjeta") if card_total.positive?
  end
  month = month.next_month
end
tx!(tarjeta, TODAY - 3, "IKEA", 249.90, category: category.(:home_improvement), merchant: merchants["IKEA"], notes: "Estantería salón")
tx!(nomina, TODAY - 12, "Reembolso gastos viaje", -184.20, category: category.(:income), tags: [ tags[:reembolsable] ])

# Investment accounts: monthly valuations with some drift.
[ [ robo, 6_800, 7_334 ], [ ahorro, 11_900, 12_572.24 ], [ orange, 22_100, 22_627.65 ], [ coche, 14_500, 13_200 ] ].each do |account, from, to|
  steps = 8
  (1..steps).each do |index|
    date = START + (index * 30).days
    date = TODAY if date > TODAY || index == steps
    value = from + (to - from) * index / steps.to_f + rand(-150..150)
    valuation!(account, date, index == steps ? to : value.round(2))
  end
end

# The other family members and the household split.
daniel = users[:daniel]
maria = users[:maria]
d_nomina = account!(family, daniel, "Bankinter Nomina", Depository.new(subtype: "payroll"), 21_000, institution: "Bankinter", domain: "bankinter.com")
account!(family, daniel, "Bankinter Roboadvisor", Investment.new(subtype: "brokerage"), 15_817.14, institution: "Bankinter", domain: "bankinter.com")
account!(family, daniel, "Imagin", Depository.new(subtype: "checking"), 0, institution: "imagin", domain: "imagin.com")
m_nomina = account!(family, maria, "Bankinter Nomina Maria", Depository.new(subtype: "payroll"), 20_400, institution: "Bankinter", domain: "bankinter.com")
account!(family, maria, "Caixabank", Depository.new(subtype: "checking"), 1_399.41, institution: "CaixaBank", domain: "caixabank.es")
[ d_nomina, m_nomina ].each_with_index do |account, index|
  (1..7).each do |offset|
    date = (START + offset.months).end_of_month - 2
    tx!(account, date, "Nómina", -(2_300 + index * 200), category: category.(:income)) if date <= TODAY
  end
end
[ hogar, hipoteca ].each do |account|
  AccountShare.find_or_initialize_by(account: account, user: maria).update!(permission: "full_control")
end
hogar.replace_household_members!([ { user_id: steve.id }, { user_id: maria.id } ])
(1..7).each do |offset|
  date = START.beginning_of_month + offset.months + 2.days
  tx!(hogar, date, "Aportación Maria", -650) if date <= TODAY
end

# Scheduled payments for the Agenda.
[ [ "Netflix", 12.99, 5, :subscriptions ], [ "Iberdrola", 85, 1, :utilities ], [ "Movistar", 45, 3, :utilities ] ].each do |title, amount, day, cat|
  family.scheduled_payments.create!(title: title, amount: amount, currency: "EUR", frequency: "monthly", payment_type: "expense",
    account: nomina, category: category.(cat), start_date: TODAY.beginning_of_month + (day - 1).days, status: "active",
    next_run_date: TODAY.beginning_of_month + (day - 1).days, frequency_day: day)
rescue ActiveRecord::RecordInvalid, ActiveModel::UnknownAttributeError => error
  puts "Skipping scheduled payment #{title}: #{error.message}"
end

puts "Materializing balances..."
family.accounts.reload.each do |account|
  Balance::Materializer.new(account, strategy: :forward).materialize_balances
rescue => error
  puts "  #{account.name}: #{error.class}: #{error.message}"
end

puts "Demo family ready: #{family.accounts.count} accounts, #{Entry.where(account: family.accounts).count} entries."
puts "Sign in with #{EMAILS.first} / #{PASSWORD}"
