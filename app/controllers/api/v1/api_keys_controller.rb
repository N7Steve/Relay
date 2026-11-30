# frozen_string_literal: true

# Creates a personal API key from the Relay web app, like classic
# Settings::ApiKeysController#create. The plain key is returned once and is
# never readable again. Listing and revoking use the list_api_keys and
# revoke_api_key actions.
class Api::V1::ApiKeysController < Api::V1::BaseController
  before_action -> { authorize_scope!(:write) }
  before_action :require_web_session!

  def create
    plain_key = ApiKey.generate_secure_key
    api_key = current_resource_owner.api_keys.build(api_key_params)
    api_key.key = plain_key

    if api_key.save
      render json: {
        id: api_key.id,
        name: api_key.name,
        scopes: api_key.scopes,
        source: api_key.source,
        created_at: api_key.created_at,
        key: plain_key
      }, status: :created
    else
      render json: { error: "validation_failed", message: api_key.errors.full_messages.join(", ") },
             status: :unprocessable_entity
    end
  end

  private

    # Classic keys carry exactly one permission level: read or read_write.
    def api_key_params
      permitted = params.require(:api_key).permit(:name, :scopes)
      permitted[:scopes] = [ permitted[:scopes] ] if permitted[:scopes].present?
      permitted
    end
end
