# frozen_string_literal: true

# Serves the Relay web app (the Angular build of web/) on its own port while
# the classic interface keeps working on the usual one. Both ports reach the
# same Rails process, so the web app talks to /api/v1 on its own origin with
# the shared session cookie. Requests on other ports pass through untouched.
class WebFrontend
  DEFAULT_PORT = 3003
  # Rails endpoints the web app uses or must not shadow on its port: the APK
  # download linked from settings and the CSV feed Google Sheets reads.
  PASSTHROUGH = %r{\A/(?:api|rails|oauth|auth|cable|\.well-known)(?:/|\z)|\A/(?:up|android/relay\.apk|reports/export_transactions\.csv)\z}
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
    port: ENV.fetch("RELAY_WEB_PORT", DEFAULT_PORT))
    @app = app
    @root = File.expand_path(root)
    @port = Integer(port)
    @files = Rack::Files.new(@root)
  end

  def call(env)
    request = Rack::Request.new(env)
    return @app.call(env) unless request.port == @port && File.file?(index_path)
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
    def index_path
      File.join(@root, "index.html")
    end

    def serve(env, path, cache:)
      status, headers, body = @files.call(env.merge(Rack::PATH_INFO => path))
      headers = headers.merge(SECURITY_HEADERS).merge("cache-control" => cache)
      [ status, headers, body ]
    end
end
