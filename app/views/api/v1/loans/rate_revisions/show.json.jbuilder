# frozen_string_literal: true

json.partial! "api/v1/loans/revision", revision: @rate_revision, as_of: Date.current
