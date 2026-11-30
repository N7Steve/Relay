# frozen_string_literal: true

# A loan's terms written through the API (Relay web's loan page): the same
# flows the classic loan screens run (app/controllers/loans/*). The route's
# :loan_id is the loan ACCOUNT's id, as on GET /loans/:id; writing needs the
# read_write scope and owner or full-control permission on that account.
#
# Every change of terms ends in Loan#terms_changed!, which records the
# revisions now due, keeps the Agenda instalment in step and recalculates the
# account. Contract-managed loans stay closed: nothing here writes an entry
# except through the loan's own flows (Loan::ContractWrites).
class Api::V1::Loans::BaseController < Api::V1::BaseController
  before_action :ensure_write_scope
  before_action :set_loan_account

  private
    def ensure_write_scope
      authorize_scope!(:write)
    end

    def set_loan_account
      raise ActiveRecord::RecordNotFound, "Loan not found" unless valid_uuid?(params[:loan_id])

      @account = current_resource_owner.family.accounts
                                       .accessible_by(current_resource_owner)
                                       .visible
                                       .where(accountable_type: "Loan")
                                       .find(params[:loan_id])
      api_access.require_account!(@account, :write)
      @loan = @account.loan
    end

    def render_record_errors(record)
      messages = record.errors.full_messages
      render_json({ error: "validation_failed", message: messages.to_sentence, errors: messages }, status: :unprocessable_entity)
    end

    # Permitted attributes, typed strictly: a value that does not parse is a
    # 422 rather than the silent nil/zero ActiveModel casting would give. A
    # blank value clears the field (the model validates whether it may).
    def typed_attributes(scope, decimals: [], dates: [], integers: [], booleans: [], strings: [])
      raw = params.require(scope).permit(*(decimals + dates + integers + booleans + strings)).to_h.symbolize_keys
      raw.each_with_object({}) do |(key, value), attributes|
        attributes[key] = if value.blank? && !value.in?([ false ])
          nil
        elsif key.in?(decimals) then Api::Input.decimal(value, name: key)
        elsif key.in?(dates) then Api::Input.date(value, name: key)
        elsif key.in?(integers) then integer(value, name: key)
        elsif key.in?(booleans) then ActiveModel::Type::Boolean.new.cast(value)
        else value.to_s.strip
        end
      end
    end

    def integer(value, name:)
      raise Api::Input::Invalid, "#{name} must be an integer" unless value.to_s.match?(/\A-?\d+\z/)

      value.to_i
    end
end
