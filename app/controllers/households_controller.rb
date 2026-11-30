class HouseholdsController < ApplicationController
  def show
    @dashboard = Account::Household::Dashboard.new(Current.user, period: Period.calendar_month(params[:month]), account_id: params[:account_id])
    @portfolio = converted { @dashboard.portfolio }
    @history = converted { @dashboard.history }
    @account = @dashboard.account
    return unless @account

    @report = converted do
      @account.household_report(period: @dashboard.period).tap(&:expenses)
    end
    @lifetime_report = converted { @dashboard.lifetime_report.tap(&:members) }
    @can_write = @account.permission_for(Current.user).in?(%i[owner full_control])
  end

  private
    def converted
      yield
    rescue Money::ConversionError
      nil
    end
end
