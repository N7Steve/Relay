module Relay
  class << self
    def version
      Semver.new(semver)
    end

    # Resolved once per process: the classic user menu renders it on every
    # page, and outside production it would otherwise fork git each time.
    def commit_sha
      return @commit_sha if defined?(@commit_sha)

      @commit_sha = if Rails.env.production?
        ENV["BUILD_COMMIT_SHA"]
      else
        IO.popen(%w[git rev-parse HEAD], err: File::NULL, &:read).strip.presence
      end
    rescue SystemCallError
      @commit_sha = nil
    end

    private
      def semver
        stripped_content = Rails.root.join(".relay-version").read.strip
        stripped_content.presence || "n/a: #{commit_sha}"
      rescue Errno::ENOENT
        "n/a: #{commit_sha || 'unknown'}"
      end
  end
end
