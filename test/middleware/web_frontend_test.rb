# frozen_string_literal: true

require "test_helper"

class WebFrontendTest < ActiveSupport::TestCase
  setup do
    @root = Dir.mktmpdir("relay-web-")
    File.write(File.join(@root, "index.html"), "<app-root></app-root>")
    File.write(File.join(@root, "main-ABCDEFGH.js"), "console.log('relay')")
    File.write(File.join(@root, "favicon.svg"), "<svg></svg>")
    rails = ->(_env) { [ 200, { "content-type" => "text/plain" }, [ "rails" ] ] }
    @middleware = WebFrontend.new(rails, root: @root, port: 3002)
  end

  teardown do
    FileUtils.remove_entry(@root)
  end

  test "other ports reach Rails unchanged" do
    assert_equal "rails", body(get("/accounts", port: 3003))
    assert_equal "rails", body(get("/", port: 3003))
  end

  test "client routes render the application shell without caching" do
    status, headers, = response = get("/accounts/123", port: 3002)

    assert_equal 200, status
    assert_equal "<app-root></app-root>", body(response)
    assert_equal "no-cache", headers["cache-control"]
    assert_includes headers["content-security-policy"], "frame-ancestors 'none'"
  end

  test "hashed build files are cached permanently" do
    status, headers, = response = get("/main-ABCDEFGH.js", port: 3002)

    assert_equal 200, status
    assert_equal "console.log('relay')", body(response)
    assert_equal "public, max-age=31536000, immutable", headers["cache-control"]
  end

  test "API, health and OAuth requests still reach Rails on the web port" do
    %w[/api/v1/web_session /up /rails/active_storage/blobs/x /oauth/authorize /.well-known/oauth-authorization-server].each do |path|
      assert_equal "rails", body(get(path, port: 3002)), path
    end
  end

  test "the Android APK and the Google Sheets CSV feed reach Rails on the web port" do
    %w[/android/relay.apk /reports/export_transactions.csv].each do |path|
      assert_equal "rails", body(get(path, port: 3002)), path
    end
    assert_equal "<app-root></app-root>", body(get("/android", port: 3002))
    assert_equal "<app-root></app-root>", body(get("/reports", port: 3002))
  end

  test "emailed confirmations and provider callbacks reach Rails on the web port" do
    %w[/email_confirmation/new /enable_banking_items/callback /google_drive_connection/callback].each do |path|
      assert_equal "rails", body(get("#{path}?code=abc", port: 3002)), path
    end
    assert_equal "<app-root></app-root>", body(get("/enable_banking_items", port: 3002))
  end

  test "in production Relay web answers on every port but the classic one" do
    middleware = WebFrontend.new(->(_env) { [ 200, {}, [ "rails" ] ] }, root: @root, port: 3002, classic_port: 3003, every_port: true)
    serve = ->(url) { body(middleware.call(Rack::MockRequest.env_for(url))) }

    assert_equal "<app-root></app-root>", serve.("https://relay.example.com/accounts")
    assert_equal "<app-root></app-root>", serve.("http://relay.test:3002/")
    assert_equal "rails", serve.("http://relay.test:3003/accounts")
    assert_equal "rails", serve.("https://relay.example.com/api/v1/accounts")
  end

  test "MCP and Sidekiq reach Rails on the web port" do
    %w[/mcp /mcp/files/download /sidekiq].each do |path|
      assert_equal "rails", body(get(path, port: 3002)), path
    end
  end

  test "Relay web takes the main port unless RELAY_WEB_PORT says otherwise" do
    with_env_overrides(RELAY_WEB_PORT: nil) { assert_equal 3002, WebFrontend.port }
    with_env_overrides(RELAY_WEB_PORT: "8080") { assert_equal 8080, WebFrontend.port }
    with_env_overrides(RELAY_WEB_PORT: "web") { assert_equal 3002, WebFrontend.port }
    with_env_overrides(RELAY_CLASSIC_PORT: nil) { assert_equal 3003, WebFrontend.classic_port }
    with_env_overrides(RELAY_CLASSIC_PORT: "8443") { assert_equal 8443, WebFrontend.classic_port }
  end

  test "paths cannot escape the build folder" do
    assert_equal "<app-root></app-root>", body(get("/../../etc/passwd", port: 3002))
    assert_equal "<app-root></app-root>", body(get("/%2e%2e/%2e%2e/etc/passwd", port: 3002))
  end

  test "only reads are served on the web port outside the API" do
    status, = @middleware.call(Rack::MockRequest.env_for("http://relay.test:3002/sessions", method: "POST"))
    assert_equal 405, status
  end

  test "without a build every port reaches Rails" do
    File.delete(File.join(@root, "index.html"))
    assert_equal "rails", body(get("/", port: 3002))
  end

  private
    def get(path, port:)
      @middleware.call(Rack::MockRequest.env_for("http://relay.test:#{port}#{path}"))
    end

    def body(response)
      chunks = []
      response[2].each { |chunk| chunks << chunk }
      response[2].close if response[2].respond_to?(:close)
      chunks.join
    end
end
