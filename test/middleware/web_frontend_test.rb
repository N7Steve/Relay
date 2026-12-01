# frozen_string_literal: true

require "test_helper"

class WebFrontendTest < ActiveSupport::TestCase
  setup do
    @root = Dir.mktmpdir("relay-web-")
    File.write(File.join(@root, "index.html"), "<app-root></app-root>")
    File.write(File.join(@root, "main-ABCDEFGH.js"), "console.log('relay')")
    File.write(File.join(@root, "favicon.svg"), "<svg></svg>")
    rails = ->(_env) { [ 200, { "content-type" => "text/plain" }, [ "rails" ] ] }
    @middleware = WebFrontend.new(rails, root: @root, port: 3003)
  end

  teardown do
    FileUtils.remove_entry(@root)
  end

  test "other ports reach Rails unchanged" do
    assert_equal "rails", body(get("/accounts", port: 3002))
    assert_equal "rails", body(get("/", port: 3002))
  end

  test "client routes render the application shell without caching" do
    status, headers, = response = get("/accounts/123", port: 3003)

    assert_equal 200, status
    assert_equal "<app-root></app-root>", body(response)
    assert_equal "no-cache", headers["cache-control"]
    assert_includes headers["content-security-policy"], "frame-ancestors 'none'"
  end

  test "hashed build files are cached permanently" do
    status, headers, = response = get("/main-ABCDEFGH.js", port: 3003)

    assert_equal 200, status
    assert_equal "console.log('relay')", body(response)
    assert_equal "public, max-age=31536000, immutable", headers["cache-control"]
  end

  test "API, health and OAuth requests still reach Rails on the web port" do
    %w[/api/v1/web_session /up /rails/active_storage/blobs/x /oauth/authorize /.well-known/oauth-authorization-server].each do |path|
      assert_equal "rails", body(get(path, port: 3003)), path
    end
  end

  test "the Android APK and the Google Sheets CSV feed reach Rails on the web port" do
    %w[/android/relay.apk /reports/export_transactions.csv].each do |path|
      assert_equal "rails", body(get(path, port: 3003)), path
    end
    assert_equal "<app-root></app-root>", body(get("/android", port: 3003))
    assert_equal "<app-root></app-root>", body(get("/reports", port: 3003))
  end

  test "paths cannot escape the build folder" do
    assert_equal "<app-root></app-root>", body(get("/../../etc/passwd", port: 3003))
    assert_equal "<app-root></app-root>", body(get("/%2e%2e/%2e%2e/etc/passwd", port: 3003))
  end

  test "only reads are served on the web port outside the API" do
    status, = @middleware.call(Rack::MockRequest.env_for("http://relay.test:3003/sessions", method: "POST"))
    assert_equal 405, status
  end

  test "without a build every port reaches Rails" do
    File.delete(File.join(@root, "index.html"))
    assert_equal "rails", body(get("/", port: 3003))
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
