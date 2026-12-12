require "sidekiq/web"
require "sidekiq/cron/web"

Rails.application.routes.draw do
  resources :enable_banking_items, only: [ :new, :create, :update, :destroy ] do
    collection do
      get :callback
      post :link_accounts
      get :select_existing_account
      post :link_existing_account
    end
    member do
      post :sync
      get :select_bank
      post :authorize
      post :reauthorize
      get :setup_accounts
      post :complete_account_setup
      post :new_connection
    end
  end
  use_doorkeeper do |mapping|
    mapping.controllers authorizations: "oauth/authorizations", tokens: "oauth/tokens"
  end
  post "/mcp", to: "mcp#create"
  post "/mcp/files", to: "mcp_files#upload"
  get "/mcp/files/download", to: "mcp_files#download"
  match "/mcp", to: "mcp#unsupported", via: [ :get, :delete ]
  get "/.well-known/oauth-protected-resource/mcp", to: "mcp_metadata#resource"
  get "/.well-known/oauth-authorization-server", to: "mcp_metadata#authorization_server"
  # MFA routes
  resource :mfa, controller: "mfa", only: [ :new, :create ] do
    get :verify
    post :verify, to: "mfa#verify_code"
    post :webauthn_options
    post :verify_webauthn
    delete :disable
  end

  mount Lookbook::Engine, at: "/design-system" unless Rails.env.production?

  if Rails.env.development?
    mount Rswag::Api::Engine => "/api-docs"
    mount Rswag::Ui::Engine => "/api-docs"
  end

  # Break-glass queue tooling. Development mounts it open for convenience;
  # everywhere else (production, staging, test) the route only exists for a
  # signed-in super admin — see app/constraints/super_admin_constraint.rb.
  # An optional basic-auth second layer can be enabled via SIDEKIQ_WEB_USERNAME
  # and SIDEKIQ_WEB_PASSWORD (config/initializers/sidekiq.rb).
  if Rails.env.development?
    mount Sidekiq::Web => "/sidekiq"
  else
    constraints SuperAdminConstraint.new do
      mount Sidekiq::Web => "/sidekiq"
    end
  end

  resource :family_accounts, only: %i[show update]

  resources :family_exports, only: %i[new create index destroy] do
    member do
      get :download
      post :cancel
    end
  end

  resource :google_drive_connection, only: :destroy do
    post :connect
    get :callback
  end

  resource :google_drive_oauth_configuration, only: :update

  resources :google_drive_export_schedules, except: [ :index, :show ] do
    member do
      post :run_now
    end
  end

  resources :syncs, only: [] do
    member do
      post :cancel
    end
  end

  get "exports/archive/:token", to: "archived_exports#show", as: :archived_export

  get "changelog", to: "pages#changelog"
  get "release_highlight", to: "release_highlights#show"
  patch "release_highlight/dismiss", to: "release_highlights#dismiss"
  get "feedback", to: "pages#feedback"
  get "dashboard/cash_flow", to: "cash_flows#show", as: :dashboard_cash_flow
  patch "dashboard/preferences", to: "pages#update_preferences"
  patch "dashboard/sections/:section_key/hidden", to: "pages#update_section_hidden", as: :dashboard_section_hidden

  resource :current_session, only: %i[update]

  resource :registration, only: %i[new create]
  resources :sessions, only: %i[index new create destroy]
  # Passwordless sign-in with a discoverable passkey. Unauthenticated by design;
  # rate limited alongside the MFA WebAuthn endpoints in Rack::Attack.
  post "/sessions/passkey_options", to: "passkey_sessions#options", as: :passkey_session_options
  post "/sessions/passkey", to: "passkey_sessions#create", as: :passkey_session
  get "/auth/mobile/:provider", to: "sessions#mobile_sso_start"
  match "/auth/:provider/callback", to: "sessions#openid_connect", via: %i[get post]
  match "/auth/failure", to: "sessions#failure", via: %i[get post]
  get "/auth/logout/callback", to: "sessions#post_logout"
  resource :oidc_account, only: [] do
    get :link, on: :collection
    post :create_link, on: :collection
    get :new_user, on: :collection
    post :create_user, on: :collection
  end
  resource :password_reset, only: %i[new create edit update]
  resource :password, only: %i[edit update]
  resource :email_confirmation, only: :new

  resources :users, only: %i[update destroy] do
    delete :reset, on: :member
    patch :rule_prompt_settings, on: :member
    get :resend_confirmation_email, on: :member
  end

  resource :onboarding, only: :show do
    collection do
      get :preferences
      get :goals
    end
  end

  namespace :settings do
    resource :profile, only: [ :show, :destroy ]
    resource :preferences, only: %i[show update]
    resource :budget_shares, only: :update
    resource :appearance, only: %i[show update]
    resource :debug, only: :show
    resource :background_jobs, controller: "background_jobs", only: :show do
      post :cancel
    end
    resource :hosting, only: %i[show update] do
      delete :clear_cache, on: :collection
    end
    resource :security, only: :show
    resources :webauthn_credentials, only: %i[create destroy] do
      post :options, on: :collection
    end
    resources :sso_identities, only: :destroy
    resources :api_keys, only: [ :index, :show, :new, :create, :destroy ]
    resources :pending_changes, only: [ :index, :show ] do
      post :approve, on: :member
      post :reject, on: :member
    end
    resource :guides, only: :show
    get "bank_sync", to: redirect("/settings/providers", status: 301)
    resource :providers, only: %i[show update] do
      collection do
        post :sync_all
        post ":provider_key/sync", action: :sync, as: :sync_provider
        get ":provider_key/connect_form", action: :connect_form, as: :connect_form
      end
    end
  end

  resources :tags, except: :show do
    resources :deletions, only: %i[new create], module: :tag
    delete :destroy_all, on: :collection
  end

  namespace :tag do
    resource :dropdown, only: :show
  end

  namespace :category do
    resource :dropdown, only: :show
  end

  resources :categories, except: :show do
    resources :deletions, only: %i[new create], module: :category

    get :merge, on: :collection
    post :perform_merge, on: :collection
    post :bootstrap, on: :collection
    delete :destroy_all, on: :collection
  end

  resource :household, only: :show

  resources :reports, only: %i[index] do
    patch :update_preferences, on: :collection
    get :export_transactions, on: :collection
    get :google_sheets_instructions, on: :collection
    get :print, on: :collection
    get :picker, on: :collection
  end

  # Hub page fronting budgets + goals under a single "Plan" nav entry.
  resource :plan, only: :show

  resources :budgets, only: %i[index show edit update destroy], param: :month_year do
    post :copy_previous, on: :member
    get :picker, on: :collection

    resources :budget_categories, only: %i[index show update] do
      post :move, on: :collection
    end
  end

  resources :goals do
    member do
      patch :pause
      patch :resume
      patch :complete
      patch :archive
      patch :unarchive
      patch :reopen
      # Two actions on one path rather than one action branching on the verb:
      # HEAD routes like GET but `request.get?` is false for it, so a branch
      # would send a HEAD request down the write path. A goal can be partly
      # spent more than once, so the write is a POST, not a PATCH on the goal.
      get :consume
      post :consume, action: :record_consumption, as: nil
    end

    resources :pledges, only: %i[new create destroy], controller: "goal_pledges" do
      member do
        patch :renew
      end
    end
  end

  resources :family_merchants, only: %i[index new create edit update destroy] do
    collection do
      get :merge
      post :perform_merge
    end
  end

  get :exchange_rate, to: "exchange_rates#show"

  resources :transfers, only: %i[new create destroy show update] do
    member do
      patch :tags, action: :update_tags
      patch :reject_match
    end
  end

  resources :imports, only: %i[index new show create update destroy] do
    member do
      post :publish
      put :revert
      put :apply_template
      post :cancel
      get :summary
    end

    resource :upload, only: %i[show update], module: :import
    resource :configuration, only: %i[show update], module: :import
    resource :clean, only: :show, module: :import
    resource :confirm, only: :show, module: :import
    resource :qif_category_selection, only: %i[show update], module: :import

    resources :rows, only: %i[show update], module: :import
    resources :mappings, only: :update, module: :import
  end

  resources :holdings, only: %i[index new show update destroy] do
    member do
      post :unlock_cost_basis
      patch :remap_security
      post :reset_security
    end
  end
  resources :trades, only: %i[show new create update destroy] do
    member do
      post :unlock
    end
  end
  resources :investment_values, only: %i[new create show update]

  resources :valuations, only: %i[show new create update destroy] do
    post :confirm_create, on: :collection
    post :confirm_update, on: :member
  end

  namespace :transactions do
    resource :bulk_deletion, only: :create
    resource :bulk_update, only: %i[new create]
    resource :categorize, only: %i[show create] do
      patch :assign_entry, on: :collection
      get :preview_rule, on: :collection
    end
  end

  resources :transactions, only: %i[index new create show update destroy] do
    resource :split, only: %i[new create edit update destroy]
    resource :transfer_match, only: %i[new create]
    resource :pending_duplicate_merges, only: %i[new create]
    resource :category, only: :update, controller: :transaction_categories
    resources :attachments, only: %i[show create destroy], controller: :transaction_attachments

    collection do
      delete :clear_filter
      patch :update_preferences
      patch :toggle_compact_view
      get :descriptions, to: "transactions/descriptions#index"
    end

    member do
      get :convert_to_trade
      post :create_trade_from_transaction
      delete :retract_scheduled
      post :merge_duplicate
      post :dismiss_duplicate
      post :unlock
      patch :tags, action: :update_tags
    end
  end

  resources :scheduled_payments, only: %i[index new create edit update destroy] do
    collection do
      post :run_now
    end
    member do
      post :toggle_status
      get  :confirm_entry_form
      post :confirm_entry
      post :reject_entry
      post :restore_entry
      post :retract_entry
      post :confirm_scheduled_date
      post :skip_scheduled_date
    end
  end

  resources :insights, only: %i[index] do
    collection do
      post :refresh
    end

    member do
      patch :acknowledge
      patch :unacknowledge
    end
  end

  resources :accountable_sparklines, only: :show, param: :accountable_type

  direct :entry do |entry, options|
    if entry.new_record?
      route_for entry.entryable_name.pluralize, options
    else
      route_for entry.entryable_name, entry, options
    end
  end

  resources :rules, except: :show do
    member do
      get :confirm
      post :apply
    end

    collection do
      delete :destroy_all
      get :confirm_all
      post :apply_all
    end
  end

  resources :accounts, only: %i[index new show destroy], shallow: true do
    member do
      post :sync
      get :sparkline
      patch :toggle_active
      patch :toggle_archived
      patch :set_default
      patch :remove_default
      get :select_provider
      get :confirm_unlink
      delete :unlink
    end

    collection do
      post :sync_all
      get :sidebar
    end

    resource :sharing, only: [ :show, :update ], controller: "account_sharings"
    resource :household, only: [ :show, :update ], controller: "account_households"
    resources :household_contributions, only: [ :create, :update, :destroy ], controller: "account_household_contributions" do
      post :record_suggested, on: :collection
    end
  end

  resources :account_statements, only: %i[index show create update destroy] do
    member do
      patch :link
      patch :unlink
      patch :reject
    end
  end

  # Convenience routes for polymorphic paths
  # Example: account_path(Account.new(accountable: Depository.new)) => /depositories/123
  direct :edit_account do |model, options|
    route_for "edit_#{model.accountable_name}", model, options
  end

  resources :depositories, only: %i[new create edit update]
  resources :investments, only: %i[new create edit update]
  resources :properties, only: %i[new create edit update] do
    member do
      get :balances
      patch :update_balances

      get :address
      patch :update_address
    end
  end
  resources :vehicles, only: %i[new create edit update]
  resources :credit_cards, only: %i[new create edit update]
  resources :loans, only: %i[new create edit update] do
    scope module: :loans do
      resources :rate_periods, only: %i[new create edit update destroy]
      resources :rate_bonuses, only: %i[new create edit update destroy]
      resources :rate_revisions, only: %i[edit update destroy]
      resource :rate_review, only: :create
      resources :reference_rates, only: %i[new create]
      resources :prepayments, only: %i[new create destroy]
      resource :instalment_series, only: %i[new create]
      resource :scenario, only: :show
    end
  end
  resources :cryptos, only: %i[new create edit update]
  resources :other_assets, only: %i[new create edit update]
  resources :other_liabilities, only: %i[new create edit update]


  resources :invite_codes, only: %i[index create destroy]

  resources :invitations, only: [ :new, :create, :destroy ] do
    get :accept, on: :member
  end

  # API routes
  namespace :api do
    namespace :v1 do
      post "files", to: "files#upload"
      get "files/download", to: "files#download"
      # Authentication endpoints
      post "auth/signup", to: "auth#signup"
      post "auth/login", to: "auth#login"
      post "auth/refresh", to: "auth#refresh"
      post "auth/sso_exchange", to: "auth#sso_exchange"
      post "auth/sso_link", to: "auth#sso_link"
      post "auth/sso_create_account", to: "auth#sso_create_account"
      post "auth/logout", to: "auth#logout"

      # Cookie session for the Relay web app (web/), shared with the classic UI
      resource :web_session, only: %i[show create destroy] do
        post :mfa, action: :verify_mfa
      end
      # Browser flows of the Relay web app, with the classic policies
      resource :web_registration, only: %i[show create]
      resource :web_password_reset, only: %i[show create update]
      resources :web_invitations, only: :show, param: :token do
        post :accept, on: :member
      end
      resource :email_change, only: %i[show create] do
        post :resend
      end
      resource :mcp_instructions, only: %i[show update]
      scope :enable_banking do
        post "connections", to: "enable_banking#create"
        get "connections/:id/aspsps", to: "enable_banking#aspsps"
        post "connections/:id/authorize", to: "enable_banking#authorize"
        post "connections/:id/reauthorize", to: "enable_banking#reauthorize"
      end
      resources :family_members, only: :destroy

      # Android build bundled with this server image
      get "android/updates/latest", to: "android_updates#latest"
      get "android/updates/:version_code/apk", to: "android_updates#apk", constraints: { version_code: /\d{1,10}/ }

      # Production API endpoints
      # Each action has a fixed contract; there is no caller-selected model/method.
      Mcp::Catalog.all.each_key do |operation|
        post "actions/#{operation}", to: "daily_operations#create", defaults: { operation: operation }
      end
      # Stored logos that Active Storage reserves for web sessions
      get "accounts/:id/logo", to: "logos#account", as: :account_logo
      get "merchants/:id/logo", to: "logos#merchant", as: :merchant_logo
      get "users/:id/avatar", to: "logos#user", as: :user_avatar
      resources :accounts, only: [ :index, :show ]
      resources :balances, only: [ :index, :show ]
      resources :budgets, only: [ :index, :show ]
      resources :budget_categories, only: [ :index, :show ]
      resources :categories, only: [ :index, :show, :create, :update, :destroy ] do
        post :merge, on: :collection
        post :bootstrap, on: :collection
      end
      resources :merchants, only: [ :index, :show, :create, :update, :destroy ] do
        post :merge, on: :collection
      end
      resources :rules, only: [ :index, :show ] do
        member do
          get :affected_count
          post :apply
        end
        collection do
          get :affected_count, action: :total_affected_count
          post :apply_all
          delete :destroy_all
        end
      end
      resources :rule_runs, only: [ :index, :show ]
      resources :securities, only: [ :index, :show ]
      resources :security_prices, only: [ :index, :show ]
      resources :tags, only: [ :index, :show, :create, :update, :destroy ]

      resources :transactions, only: [ :index, :show, :create, :update, :destroy ]
      resources :trades, only: [ :index, :show, :create, :update, :destroy ]
      resources :holdings, only: [ :index, :show ]
      # Loan figures (debt, instalment, rate revisions, schedule, balance
      # chart, posted interest) and a stateless what-if simulation, plus the
      # loan's terms as the classic loan screens edit them
      resources :loans, only: [ :index, :show, :create, :update ] do
        member do
          get :scenario
          get :payoff_chart
          get :interest_entries
        end
        scope module: :loans do
          resources :rate_periods, only: [ :create, :update, :destroy ]
          resources :rate_bonuses, only: [ :create, :update, :destroy ]
          resources :rate_revisions, only: [ :update, :destroy ]
          resource :rate_review, only: :create
          resources :reference_rates, only: :create
          resources :prepayments, only: [ :create, :destroy ]
          resource :instalment_series, only: :create
          resources :foreign_entries, only: :destroy
        end
      end
      resources :transfers, only: [ :index, :show ]
      resources :rejected_transfers, only: [ :index, :show ]
      resources :valuations, only: [ :index, :create, :update, :show ]
      resources :family_exports, only: [ :index, :show, :create ] do
        get :download, on: :member
      end
      # Settings flows that need a person in the browser: the Relay web session only
      resources :api_keys, only: [ :create ]
      resources :pending_changes, only: [ :index, :show ] do
        post :approve, on: :member
        post :reject, on: :member
      end
      resource :account_security, only: :show, controller: :account_security do
        patch :password, action: :update_password
        post "mfa/setup", action: :setup_mfa
        post :mfa, action: :enable_mfa
        delete :mfa, action: :disable_mfa
        delete "passkeys/:passkey_id", action: :destroy_passkey
        delete "sso_identities/:identity_id", action: :destroy_sso_identity
      end
      resource :hosting, only: %i[show update], controller: :hosting do
        delete :cache, action: :clear_cache
        post :invite_codes, action: :create_invite_code
        delete "invite_codes/:code_id", action: :destroy_invite_code
      end
      resources :instance_users, only: %i[index update destroy] do
        get :deletion, on: :member
        collection do
          delete "invitations/:invitation_id", action: :destroy_invitation
          delete "families/:family_id/invitations", action: :destroy_family_invitations
          delete "families/:family_id", action: :destroy_family
          delete "sso_identity_blocks/:block_id", action: :destroy_identity_block
        end
      end
      get "instance_system/health", to: "instance_system#health"
      get "instance_system/background_jobs", to: "instance_system#background_jobs"
      post "instance_system/background_jobs/:record_type/:id/cancel", to: "instance_system#cancel_operation"
      get "instance_system/debug_logs", to: "instance_system#debug_logs"
      get "help/guide", to: "help#guide"
      get "help/changelog", to: "help#changelog"
      resources :imports, only: [ :index, :show, :create ] do
        post :preflight, on: :collection
        get :rows, on: :member
      end
      resources :import_sessions, only: [ :show, :create ] do
        post :chunks, on: :member, action: :create_chunk
        post :publish, on: :member
      end
      resource :usage, only: [ :show ], controller: :usage
      resource :context, only: [ :show ], controller: :context
      resource :cash_flow, only: [ :show ], controller: :cash_flows
      resource :balance_sheet, only: [ :show ], controller: :balance_sheet
      resources :insights, only: [ :index ]
      resource :family_settings, only: [ :show ], controller: :family_settings
      # Family section: a family manager's view of the other members' accounts
      resource :family_accounts, only: %i[show update], controller: :family_accounts
      post :sync, to: "sync#create", as: :sync_job
      resources :syncs, only: [ :index, :show ] do
        get :latest, on: :collection
      end
      resources :provider_connections, only: [ :index ]

      get "users/reset/status", to: "users#reset_status"
      delete "users/reset", to: "users#reset"
      delete "users/me", to: "users#destroy"

      # Test routes for API controller testing (only available in test environment)
      if Rails.env.test?
        get "test", to: "test#index"
        get "test_not_found", to: "test#not_found"
        get "test_family_access", to: "test#family_access"
        get "test_scope_required", to: "test#scope_required"
        get "test_multiple_scopes_required", to: "test#multiple_scopes_required"
      end
    end
  end

  resources :currencies, only: %i[show]

  resources :impersonation_sessions, only: [ :create ] do
    post :join, on: :collection
    delete :leave, on: :collection

    member do
      put :approve
      put :reject
      put :complete
    end
  end

  get "android/relay.apk", to: "android_apps#show", as: :android_app

  get "redis-configuration-error", to: "pages#redis_configuration_error"

  # Reveal health status on /up that returns 200 if the app boots with no exceptions, otherwise 500.
  # Can be used by load balancers and uptime monitors to verify that the app is live.
  get "up" => "rails/health#show", as: :rails_health_check

  # Render dynamic PWA files from app/views/pwa/*
  get "service-worker" => "pwa#service_worker", as: :pwa_service_worker, defaults: { format: :js }
  get "manifest" => "pwa#manifest", as: :pwa_manifest, defaults: { format: :json }

  get "imports/:import_id/upload/sample_csv", to: "import/uploads#sample_csv", as: :import_upload_sample_csv

  privacy_url = ENV["LEGAL_PRIVACY_URL"].presence
  terms_url = ENV["LEGAL_TERMS_URL"].presence
  get "privacy", to: privacy_url ? redirect(privacy_url) : "pages#privacy"
  get "terms", to: terms_url ? redirect(terms_url) : "pages#terms"

  # Admin namespace for super admin functionality
  namespace :admin do
    resources :sso_providers do
      member do
        patch :toggle
        post :test_connection
      end
    end
    resources :users, only: [ :index, :update, :destroy ] do
      get :deletion, on: :member
    end
    resources :sso_identity_blocks, only: [ :destroy ]
    resources :invitations, only: [ :destroy ]
    resources :families, only: [ :destroy ] do
      member do
        delete :invitations, to: "invitations#destroy_all"
      end
    end
    # Singular `resource :system_health` would otherwise route to
    # `Admin::SystemHealthsController` (Rails pluralizes the controller
    # name even for singular resources, unlike its plural siblings above
    # that happen to round-trip cleanly). The controller file is singular,
    # so name it explicitly.
    resource :system_health, only: :show, controller: "system_health"
  end

  # Defines the root path route ("/")
  root "pages#dashboard"
end
