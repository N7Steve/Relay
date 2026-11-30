# frozen_string_literal: true

# Typing an index value by hand, from the lender's notice or the official
# bulletin. Index values are instance-wide -- every family's revisions read
# them -- so only a super admin can write them. See Loans::ReferenceRatesController.
class Api::V1::Loans::ReferenceRatesController < Api::V1::Loans::BaseController
  before_action :require_super_admin!

  def create
    attributes = typed_attributes(:reference_rate, decimals: %i[value], strings: %i[index_key month])
    month = parse_month(attributes[:month])

    @reference_rate = ReferenceRate.find_or_initialize_by(index_key: attributes[:index_key], month: month)
    @reference_rate.assign_attributes(value: attributes[:value], source: "manual")

    if @reference_rate.save
      @loan.terms_changed!
      render_json({
        index_key: @reference_rate.index_key,
        month: @reference_rate.month.iso8601,
        value: @reference_rate.published_value.to_s("F"),
        source: @reference_rate.source
      }, status: :created)
    else
      render_record_errors(@reference_rate)
    end
  end

  private
    def require_super_admin!
      raise Api::Access::Forbidden, "Only a super administrator can enter index values" unless current_resource_owner.super_admin?
    end

    # A month (YYYY-MM, or any date in it); the row stores its first day.
    def parse_month(value)
      raise Api::Input::Invalid, "month must be YYYY-MM" unless value.to_s.match?(/\A\d{4}-\d{2}(-\d{2})?\z/)

      Date.strptime(value.to_s.first(7), "%Y-%m")
    rescue Date::Error
      raise Api::Input::Invalid, "month must be YYYY-MM"
    end
end
