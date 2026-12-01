# frozen_string_literal: true

# Changing the sign-in email from the Relay web app, with the flow of classic
# UsersController#update: when the instance requires email confirmation the
# new address is kept as unconfirmed_email until the emailed link
# (/email_confirmation/new, classic EmailConfirmationsController) is opened;
# otherwise it changes at once. Browser session only: API keys and OAuth
# tokens never change how a person signs in.
class Api::V1::EmailChangesController < Api::V1::BaseController
  before_action -> { authorize_scope!(:read) }, only: :show
  before_action -> { authorize_scope!(:write) }, except: :show
  before_action :require_web_session!

  def show
    render_json(email_payload)
  end

  def create
    email = params[:email].to_s.strip
    # unconfirmed_email has no format validation of its own (classic relies on
    # the browser's email field), so the address is checked here.
    unless email.match?(URI::MailTo::EMAIL_REGEXP) && !email.casecmp?(user.email.to_s)
      return render_validation_error(I18n.t("users.update.email_change_failed"))
    end

    if user.initiate_email_change(email)
      confirmation = Setting.require_email_confirmation
      message = I18n.t(confirmation ? "users.update.email_change_initiated" : "users.update.success")
      render_json(email_payload.merge(confirmation_sent: confirmation, message: message))
    else
      render_validation_error(user.errors.full_messages.to_sentence.presence || I18n.t("users.update.email_change_failed"))
    end
  end

  def resend
    if user.resend_confirmation_email
      render_json(email_payload.merge(confirmation_sent: true, message: I18n.t("users.resend_confirmation_email.success")))
    else
      render_validation_error(I18n.t("users.resend_confirmation_email.no_pending_change"))
    end
  end

  private
    def user
      current_resource_owner
    end

    def email_payload
      user.reload
      {
        email: user.email,
        unconfirmed_email: user.unconfirmed_email,
        confirmation_required: Setting.require_email_confirmation
      }
    end
end
