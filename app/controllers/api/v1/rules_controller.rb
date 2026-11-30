# frozen_string_literal: true

class Api::V1::RulesController < Api::V1::BaseController
  include Pagy::Backend

  BOOLEAN_FILTERS = {
    "true" => true,
    "1" => true,
    "false" => false,
    "0" => false
  }.freeze
  RESOURCE_TYPES = %w[transaction].freeze

  before_action :ensure_read_scope
  before_action :ensure_write_scope, only: %i[apply apply_all destroy_all]
  before_action :set_rule, only: %i[show affected_count apply]

  def index
    return render_invalid_resource_type_filter if invalid_resource_type_filter?

    @per_page = safe_per_page_param
    rules_query = current_resource_owner.family.rules
      .includes(:actions, conditions: :sub_conditions)
      .order(:created_at, :id)

    rules_query = rules_query.where(resource_type: params[:resource_type]) if params[:resource_type].present?
    if params[:active].present?
      active = parse_boolean_filter(params[:active])
      return if performed?

      rules_query = rules_query.where(active: active)
    end

    @pagy, @rules = pagy(
      rules_query,
      page: safe_page_param,
      limit: @per_page
    )

    render :index
  end

  def show
    render :show
  end

  # Transactions the rule would change now (classic "Confirm" dialog).
  def affected_count
    render json: { rule_id: @rule.id, count: @rule.affected_resource_count }
  end

  # Unique transactions all the family's rules would change ("Apply all").
  def total_affected_count
    rules = family_rules.to_a
    render json: { rules_count: rules.size, count: Rule.total_affected_resource_count(rules) }
  end

  # Activates the rule and applies it in the background, like classic
  # RulesController#apply. Locked attributes are overwritten unless the client
  # asks to respect them.
  def apply
    @rule.update!(active: true)
    @rule.apply_later(ignore_attribute_locks: ignore_attribute_locks?)
    render json: { rule_id: @rule.id, active: true, status: "queued" }, status: :accepted
  end

  def apply_all
    ApplyAllRulesJob.perform_later(current_resource_owner.family)
    render json: { status: "queued", rules_count: family_rules.count }, status: :accepted
  end

  def destroy_all
    count = family_rules.count
    family_rules.destroy_all
    render json: { deleted: count }
  end

  private

    def set_rule
      @rule = current_resource_owner.family.rules
        .includes(:actions, conditions: :sub_conditions)
        .find(params[:id])
    end

    def ensure_read_scope
      authorize_scope!(:read)
    end

    def ensure_write_scope
      authorize_scope!(:write)
    end

    def family_rules
      current_resource_owner.family.rules
    end

    def ignore_attribute_locks?
      return true unless params.key?(:ignore_attribute_locks)

      ActiveModel::Type::Boolean.new.cast(params[:ignore_attribute_locks])
    end

    def parse_boolean_filter(value)
      normalized = value.to_s.downcase
      return BOOLEAN_FILTERS[normalized] if BOOLEAN_FILTERS.key?(normalized)

      render_validation_error("active must be one of: true, false, 1, 0")
      nil
    end

    def invalid_resource_type_filter?
      params[:resource_type].present? && !params[:resource_type].in?(RESOURCE_TYPES)
    end

    def render_invalid_resource_type_filter
      render_validation_error("resource_type must be one of: #{RESOURCE_TYPES.join(", ")}")
    end
end
