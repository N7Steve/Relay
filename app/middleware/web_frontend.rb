# frozen_string_literal: true

# Serves Relay web, the official interface (the Angular build of web/), on
# the main port. The deprecated classic interface (Rails views) stays reachable
# on its own port (3003 on TrueNAS) until it is retired. Both ports reach the
# same Rails process, so the web app talks to /api/v1 on its own origin with the
# shared session cookie.
#
# In production Relay web also answers on every other port, so a reverse proxy
# or tunnel (Host port 80/443) shows it too; only the classic port reaches the
# Rails views. Elsewhere (development, tests) other ports pass through untouched.
class WebFrontend
  DEFAULT_PORT = 3002
  CLASSIC_PORT = 3003
  # Rails endpoints the web app uses or must not shadow on its port: the APK
  # download linked from settings, the CSV feed Google Sheets reads, the
  # emailed address confirmation and the bank and Google Drive authorization
  # callbacks registered with providers on this (main) port.
  PASSTHROUGH = %r{\A/(?:api|rails|oauth|auth|cable|mcp|sidekiq|\.well-known)(?:/|\z)|
    \A/(?:up|android/relay\.apk|reports/export_transactions\.csv|email_confirmation/new|
    enable_banking_items/callback|google_drive_connection/callback)\z}x
  # Angular's content-hashed bundles (main-O52WBEKX.js, chunk-lhM-Nvii.js).
  HASHED_ASSET = /-[A-Za-z0-9_-]{8}\.(?:js|css)\z/
  SECURITY_HEADERS = {
    "content-security-policy" => "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " \
      "img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; object-src 'none'; " \
      "frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    "x-content-type-options" => "nosniff",
    "x-frame-options" => "DENY",
    "referrer-policy" => "strict-origin-when-cross-origin"
  }.freeze

  def initialize(app, root: ENV.fetch("RELAY_WEB_ROOT") { File.expand_path("../../web/dist/browser", __dir__) },
    port: self.class.port, classic_port: self.class.classic_port, every_port: Rails.env.production?)
    @app = app
    @root = File.expand_path(root)
    @port = Integer(port)
    @classic_port = Integer(classic_port)
    @every_port = every_port
    @files = Rack::Files.new(@root)
  end

  # The host port that serves Relay web (RELAY_WEB_PORT, 3002 by default).
  def self.port
    Integer(ENV.fetch("RELAY_WEB_PORT", DEFAULT_PORT))
  rescue ArgumentError, TypeError
    DEFAULT_PORT
  end

  # The host port kept for deprecated classic Relay (RELAY_CLASSIC_PORT, 3003).
  def self.classic_port
    Integer(ENV.fetch("RELAY_CLASSIC_PORT", CLASSIC_PORT))
  rescue ArgumentError, TypeError
    CLASSIC_PORT
  end

  def call(env)
    request = Rack::Request.new(env)
    return @app.call(env) unless web_port?(request.port) && File.file?(index_path)
    return @app.call(env) if request.path_info.match?(PASSTHROUGH)
    return [ 405, { "content-type" => "text/plain", "allow" => "GET, HEAD" }, [ "Method Not Allowed" ] ] unless request.get? || request.head?

    path = Rack::Utils.clean_path_info(Rack::Utils.unescape_path(request.path_info))
    if path != "/" && File.file?(File.join(@root, path))
      serve(env, path, cache: path.match?(HASHED_ASSET) ? "public, max-age=31536000, immutable" : "no-cache")
    else
      # Client-side routes all render the application shell.
      serve(env, "/index.html", cache: "no-cache")
    end
  rescue ArgumentError
    [ 400, { "content-type" => "text/plain" }, [ "Bad Request" ] ]
  end

  private
    def web_port?(port)
      port == @port || (@every_port && port != @classic_port)
    end

    def index_path
      File.join(@root, "index.html")
    end

    def serve(env, path, cache:)
      status, headers, body = @files.call(env.merge(Rack::PATH_INFO => path))
      headers = headers.merge(SECURITY_HEADERS).merge("cache-control" => cache)
      [ status, headers, body ]
    end
end
