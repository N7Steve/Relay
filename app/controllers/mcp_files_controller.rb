# frozen_string_literal: true

class McpFilesController < McpController
  include Api::FileChannel

  private
    # Binary uploads enforce Api::FileTransfer::MAX_BYTES (100 MiB) in Api::FileChannel
    # rather than the 256 KiB JSON-RPC payload cap from McpController.
    def max_request_bytes
      nil
    end
end
