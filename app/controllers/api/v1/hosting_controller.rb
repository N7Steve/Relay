# frozen_string_literal: true

# Self-hosting settings for the Relay web app, like classic
# Settings::HostingsController and InviteCodesController: registration and
# invite codes (super administrators), logo provider, reference rates,
# automatic sync and clearing the family data cache (administrators).
# Browser session only. Stored secrets are write-only: the response says
# whether the logo key is configured, never its value.
class Api::V1::HostingController < Api::V1::BaseController
  ONBOARDING_FIELDS = %i[onboarding_state invite_only_default_family_id].freeze

  before_action -> { authorize_scope!(:read) }, only: :show
  before_action -> { authorize_scope!(:write) }, except: :show
  before_action :require_web_session!
  before_action :require_admin!
  before_action :require_super_admin!, only: %i[create_invite_code destroy_invite_code]

  def show
    render_json(hosting_payload)
  end

  def update
    values = hosting_params
    require_super_admin! if values.keys.intersect?(ONBOARDING_FIELDS)

    Setting.onboarding_state = values[:onboarding_state].to_s if values.key?(:onboarding_state)
    Setting.require_email_confirmation = boolean(values[:require_email_confirmation]) if values.key?(:require_email_confirmation)
    Setting.invite_only_default_family_id = values[:invite_only_default_family_id].presence if values.key?(:invite_only_default_family_id)
    Setting.external_logos_enabled = boolean(values[:external_logos_enabled]) if values.key?(:external_logos_enabled)
    if values.key?(:external_reference_rates_enabled)
      Setting.external_reference_rates_enabled = boolean(values[:external_reference_rates_enabled])
      ImportReferenceRatesJob.perform_later if Setting.external_reference_rates_enabled
    end
    Setting.brand_fetch_client_id = values[:brand_fetch_client_id].to_s.strip.presence if values.key?(:brand_fetch_client_id) && !ENV["BRAND_FETCH_CLIENT_ID"].present?
    Setting.brand_fetch_high_res_logos = boolean(values[:brand_fetch_high_res_logos]) if values.key?(:brand_fetch_high_res_logos)
    update_sync_settings(values)

    render_json(hosting_payload)
  rescue Setting::ValidationError => error
    render_validation_error(error.message)
  end

  def clear_cache
    DataCacheClearJob.perform_later(current_resource_owner.family)
    render_json({ queued: true }, status: :accepted)
  end

  def create_invite_code
    InviteCode.generate!
    render_json(hosting_payload, status: :created)
  end

  def destroy_invite_code
    InviteCode.find(params[:code_id]).destroy!
    render_json(hosting_payload)
  end

  private
    def require_admin!
      raise Api::Access::Forbidden, "Administrator required" unless current_resource_owner.admin?
    end

    def require_super_admin!
      raise Api::Access::Forbidden, "Super administrator required" unless current_resource_owner.super_admin?
    end

    def hosting_params
      return {} unless params.key?(:setting)

      params.require(:setting).permit(:onboarding_state, :require_email_confirmation, :invite_only_default_family_id, :external_logos_enabled,
        :external_reference_rates_enabled, :brand_fetch_client_id, :brand_fetch_high_res_logos, :auto_sync_enabled, :auto_sync_time).to_h.symbolize_keys
    end

    def boolean(value)
      ActiveModel::Type::Boolean.new.cast(value) == true
    end

    # Same as classic: a new time also takes the family's time zone.
    def update_sync_settings(values)
      changed = false
      if values.key?(:auto_sync_enabled)
        Setting.auto_sync_enabled = boolean(values[:auto_sync_enabled])
        changed = true
      end
      if values.key?(:auto_sync_time)
        raise Setting::ValidationError, I18n.t("settings.hostings.update.invalid_sync_time") unless Setting.valid_auto_sync_time?(values[:auto_sync_time])

        Setting.auto_sync_time = values[:auto_sync_time]
        Setting.auto_sync_timezone = current_resource_owner.family&.timezone.presence || "UTC"
        changed = true
      end
      AutoSyncScheduler.sync! if changed
    end

    def hosting_payload
      super_admin = current_resource_owner.super_admin?
      payload = {
        super_admin: super_admin,
        external_logos_enabled: ExternalAccess.enabled?(:logos),
        external_reference_rates_enabled: ExternalAccess.enabled?(:reference_rates),
        brand_fetch: {
          configured: ENV["BRAND_FETCH_CLIENT_ID"].present? || Setting.brand_fetch_client_id.present?,
          environment_override: ENV["BRAND_FETCH_CLIENT_ID"].present?,
          high_res_logos: ENV["BRAND_FETCH_HIGH_RES_LOGOS"].present? ? ENV["BRAND_FETCH_HIGH_RES_LOGOS"] == "true" : Setting.brand_fetch_high_res_logos,
          high_res_environment_override: ENV["BRAND_FETCH_HIGH_RES_LOGOS"].present?
        },
        auto_sync_enabled: Setting.auto_sync_enabled,
        auto_sync_time: Setting.auto_sync_time,
        auto_sync_timezone: Setting.auto_sync_timezone,
        require_email_confirmation: Setting.require_email_confirmation
      }
      return payload unless super_admin

      payload.merge(
        onboarding_state: Setting.onboarding_state,
        invite_only_default_family_id: Setting.invite_only_default_family_id,
        families: Family.order(:name, :created_at).map { |family| { id: family.id, name: family.name.presence || family.id.to_s.first(8) } },
        invite_codes: InviteCode.order(:created_at).map { |code| { id: code.id, token: code.token, created_at: code.created_at } }
      )
    end
end
