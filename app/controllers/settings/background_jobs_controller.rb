# frozen_string_literal: true

class Settings::BackgroundJobsController < Admin::BaseController
  def show
    @breadcrumbs = [
      [ t("breadcrumbs.home"), root_path ],
      [ t("settings.background_jobs.show.page_title"), nil ]
    ]

    @console = BackgroundJobConsole.new
    @operations = @console.operations
  end

  def cancel
    record = BackgroundJobConsole.find_operation!(params[:record_type], params[:id])
    cancelled = BackgroundJobConsole.new.cancel!(record, actor: Current.user,
      error_message: t("settings.background_jobs.cancel.cancelled_error"), source: self.class.name)

    if cancelled
      redirect_to settings_background_jobs_path, notice: t(".cancelled", type: record.class.name)
    else
      redirect_to settings_background_jobs_path, alert: t(".not_cancellable")
    end
  end
end
