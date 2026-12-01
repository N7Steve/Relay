class PasswordMailer < ApplicationMailer
  def password_reset
    @user = params[:user]
    @subject = t(".subject", product_name: product_name)
    @cta = t(".cta")
    @reset_url = reset_url

    mail to: @user.email, subject: @subject
  end

  private
    # Same path in both interfaces. A reset requested from the Relay web app
    # links to it: the configured mailer host on the web app's port (never the
    # request's Host header).
    def reset_url
      options = { token: params[:token] }
      options[:port] = params[:web_port] if params[:web_port].present?
      edit_password_reset_url(**options)
    end
end
