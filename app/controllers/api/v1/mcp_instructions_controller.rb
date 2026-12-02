# frozen_string_literal: true

# The signed-in person's custom MCP instructions (classic Preferencias · MCP,
# Settings::PreferencesController), for the Relay web app. Mcp::Instructions
# appends them to the installation's instructions for that person's MCP
# clients. Browser session only: API keys and OAuth tokens (the agents those
# instructions steer) never read or rewrite them.
class Api::V1::McpInstructionsController < Api::V1::BaseController
  before_action -> { authorize_scope!(:read) }, only: :show
  before_action -> { authorize_scope!(:write) }, except: :show
  before_action :require_web_session!

  def show
    render_json(instructions_payload)
  end

  # A blank text removes the instructions (User normalizes it to nil).
  def update
    if user.update(mcp_custom_instructions: params.fetch(:instructions).to_s)
      render_json(instructions_payload)
    else
      render_validation_error(user.errors.full_messages.to_sentence)
    end
  end

  private
    def user
      current_resource_owner
    end

    def instructions_payload
      { instructions: user.mcp_custom_instructions, max_length: User::MCP_CUSTOM_INSTRUCTIONS_MAX_LENGTH }
    end
end
