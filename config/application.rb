require_relative "boot"

require "rails/all"

# Require the gems listed in Gemfile, including any gems
# you've limited to :test, :development, or :production.
Bundler.require(*Rails.groups)

module Relay
  class Application < Rails::Application
    # Initialize configuration defaults for originally generated Rails version.
    config.load_defaults 8.1

    # Please, add to the `ignore` list any other `lib` subdirectories that do
    # not contain `.rb` files, or that should not be reloaded or eager loaded.
    # Common ones are `templates`, `generators`, or `middleware`, for example.
    config.autoload_lib(ignore: %w[assets tasks generators])

    # Configuration for the application, engines, and railties goes here.
    #
    # These settings can be overridden in specific environments using the files
    # in config/environments, which are processed later.
    #
    # config.time_zone = "Central Time (US & Canada)"
    # config.eager_load_paths << Rails.root.join("extras")

    # TODO: This is here for incremental adoption of localization.  This can be removed when all translations are implemented.
    config.i18n.fallbacks = true

    # Relay always runs as a self-hosted installation; legacy mode flags are ignored.

    # Self hosters can optionally set their own encryption keys if they want to use ActiveRecord encryption.
    if Rails.application.credentials.active_record_encryption.present?
      config.active_record.encryption = Rails.application.credentials.active_record_encryption
    end

    config.view_component.previews.controller = "LookbooksController"
    config.lookbook.preview_display_options = {
      theme: [ "light", "dark" ] # available in view as params[:theme]
    }

    # Rack::Attack's own Railtie (lib/rack/attack/railtie.rb in the gem)
    # already inserts it into the middleware stack — this explicit `use` was
    # a second, redundant insertion (confirmed via `bin/rails middleware`,
    # which listed Rack::Attack twice). Since Rack::Attack's counters
    # increment once per middleware pass, every throttle in
    # config/initializers/rack_attack.rb was silently firing at half its
    # documented limit. Removed rather than kept as a second layer, since
    # nothing in the app relies on it running twice and the halved limits
    # were undocumented/accidental, not a deliberate stricter policy.

    config.x.ui = ActiveSupport::OrderedOptions.new
    default_layout = ENV.fetch("DEFAULT_UI_LAYOUT", "dashboard")
    config.x.ui.default_layout = default_layout.in?(%w[dashboard intro]) ? default_layout : "dashboard"

    config.x.debug_log = ActiveSupport::OrderedOptions.new
    retention_days = ENV.fetch("DEBUG_LOG_RETENTION_DAYS", "90").to_i
    config.x.debug_log.retention_days = retention_days.positive? ? retention_days : 90

    # Handle OmniAuth/OIDC errors gracefully (must be before OmniAuth middleware)
    require_relative "../app/middleware/omniauth_error_handler"
    config.middleware.use OmniauthErrorHandler

    # The Relay web app (web/) on its own port; see docs/hosting/relay-web.md.
    require_relative "../app/middleware/web_frontend"
    config.middleware.insert_before ActionDispatch::Executor, WebFrontend
  end
end
