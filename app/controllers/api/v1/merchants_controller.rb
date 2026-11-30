# frozen_string_literal: true

module Api
  module V1
    class MerchantsController < BaseController
      before_action -> { authorize_scope!(:read) }, only: [ :index, :show ]
      before_action -> { authorize_scope!(:write) }, only: [ :create, :update, :destroy, :merge ]
      before_action :set_editable_merchant, only: [ :update, :destroy ]

      def index
        family = current_resource_owner.family
        user = current_resource_owner

        family_merchant_ids = family.merchants.select(:id)
        accessible_account_ids = family.accounts.accessible_by(user).select(:id)
        provider_merchant_ids = Transaction.joins(:entry)
          .where(entries: { account_id: accessible_account_ids })
          .where.not(merchant_id: nil)
          .select(:merchant_id)

        @merchants = Merchant
          .where(id: family_merchant_ids)
          .or(Merchant.where(id: provider_merchant_ids, type: "ProviderMerchant"))
          .distinct
          .alphabetically

        render json: @merchants.map { |m| merchant_json(m) }
      rescue StandardError => e
        Rails.logger.error("API Merchants Error: #{e.message}")
        render json: { error: "Failed to fetch merchants" }, status: :internal_server_error
      end

      def show
        family = current_resource_owner.family
        user = current_resource_owner

        @merchant = family.merchants.find_by(id: params[:id]) ||
                    Merchant.joins(transactions: :entry)
                            .where(entries: { account_id: family.accounts.accessible_by(user).select(:id) })
                            .distinct
                            .find_by(id: params[:id])

        if @merchant
          render json: merchant_json(@merchant)
        else
          render json: { error: "Merchant not found" }, status: :not_found
        end
      rescue StandardError => e
        Rails.logger.error("API Merchant Show Error: #{e.message}")
        render json: { error: "Failed to fetch merchant" }, status: :internal_server_error
      end

      # One merchant from a `merchant` payload (JSON or multipart with an
      # optional custom_logo), or many from a CSV `file`.
      def create
        return create_one if params[:merchant].present?

        family = current_resource_owner.family

        unless params[:file].present?
          return render json: { error: "missing_file", message: "Please provide a CSV file." },
                        status: :unprocessable_entity
        end

        file = params[:file]

        if file.size > Import::MAX_CSV_SIZE
          return render json: {
            error: "file_too_large",
            message: "File is too large. Maximum size is #{Import::MAX_CSV_SIZE / 1.megabyte}MB."
          }, status: :unprocessable_entity
        end

        unless Import::ALLOWED_CSV_MIME_TYPES.include?(file.content_type)
          return render json: {
            error: "invalid_file_type",
            message: "Invalid file type. Please upload a CSV file."
          }, status: :unprocessable_entity
        end

        csv = Import.parse_csv_str(file.read)

        name_header = normalized_header(csv.headers, "name")
        unless name_header
          return render json: {
            error: "missing_column",
            message: "CSV must include a 'name' column."
          }, status: :unprocessable_entity
        end

        color_header = normalized_header(csv.headers, "color")
        website_url_header = normalized_header(csv.headers, "website_url", "website url", "website")

        imported = []
        skipped = []

        csv.each do |row|
          name = row[name_header].to_s.strip
          next if name.blank?

          merchant = family.merchants.find_or_initialize_by(name: name)

          if merchant.persisted?
            skipped << { name: name, reason: "already_exists" }
            next
          end

          merchant.color = row[color_header].to_s.strip.presence if color_header
          merchant.website_url = row[website_url_header].to_s.strip.presence if website_url_header

          if merchant.save
            imported << merchant
          else
            skipped << { name: name, errors: merchant.errors.full_messages }
          end
        end

        render json: {
          imported: imported.count,
          skipped: skipped.count,
          merchants: imported.map { |m| merchant_json(m) }
        }, status: :created
      rescue CSV::MalformedCSVError => e
        render json: { error: "invalid_csv", message: "CSV could not be parsed: #{e.message}" },
               status: :unprocessable_entity
      rescue StandardError => e
        Rails.logger.error("API Merchants Import Error: #{e.message}")
        render json: { error: "internal_server_error", message: "An unexpected error occurred" },
               status: :internal_server_error
      end

      # Same rules as classic FamilyMerchantsController#update: renaming a
      # provider merchant turns it into a family merchant for this family.
      def update
        result = customize(@merchant)
        if result.success?
          render json: merchant_json(result.merchant).merge(converted: result.converted?)
        else
          render json: { error: "validation_failed", message: result.merchant.errors.full_messages.join(", ") },
                 status: :unprocessable_entity
        end
      end

      # Family merchants are deleted; provider merchants are only unlinked from
      # this family's transactions (they are shared).
      def destroy
        if @merchant.is_a?(ProviderMerchant)
          @merchant.unlink_from_family(current_resource_owner.family)
        else
          @merchant.destroy!
        end
        head :no_content
      end

      def merge
        family = current_resource_owner.family
        valid = mergeable_merchants
        target = valid.find_by(id: params[:target_id])
        return render(json: { error: "validation_failed", message: "Target merchant not found" }, status: :unprocessable_entity) unless target

        sources = valid.where(id: Array(params[:source_ids])).where.not(id: target.id)
        return render(json: { error: "validation_failed", message: "Choose at least one merchant to merge" }, status: :unprocessable_entity) if sources.empty?

        merger = Merchant::Merger.new(family: family, target_merchant: target, source_merchants: sources)
        if merger.merge!
          render json: { merged_count: merger.merged_count, target_id: target.id }
        else
          render json: { error: "validation_failed", message: "No merchants were merged" }, status: :unprocessable_entity
        end
      rescue Merchant::Merger::UnauthorizedMerchantError => e
        render json: { error: "validation_failed", message: e.message }, status: :unprocessable_entity
      end

      private

        def create_one
          merchant = FamilyMerchant.new(merchant_attributes.merge(family: current_resource_owner.family))
          result = customize(merchant)
          if result.success?
            render json: merchant_json(result.merchant), status: :created
          else
            render json: { error: "validation_failed", message: result.merchant.errors.full_messages.join(", ") },
                   status: :unprocessable_entity
          end
        end

        # Family merchants, or provider merchants on this family's transactions
        # (classic set_merchant).
        def set_editable_merchant
          family = current_resource_owner.family
          @merchant = family.merchants.find_by(id: params[:id]) || family.assigned_merchants.find_by(id: params[:id])
          render json: { error: "Merchant not found" }, status: :not_found unless @merchant
        end

        def mergeable_merchants
          family = current_resource_owner.family
          ids = family.merchants.pluck(:id) + family.assigned_merchants.where(type: "ProviderMerchant").pluck(:id)
          Merchant.where(id: ids.uniq)
        end

        def merchant_params
          params.require(:merchant).permit(:name, :color, :website_url, :custom_logo, :delete_custom_logo)
        end

        def merchant_attributes
          merchant_params.except(:custom_logo, :delete_custom_logo)
        end

        def customize(merchant)
          Merchant::Customizer.new(
            family: current_resource_owner.family,
            merchant: merchant,
            attributes: merchant_attributes,
            custom_logo: merchant_params[:custom_logo],
            delete_custom_logo: ActiveModel::Type::Boolean.new.cast(merchant_params[:delete_custom_logo])
          ).call
        end

        def merchant_json(merchant)
          {
            id: merchant.id,
            name: merchant.name,
            type: merchant.type,
            color: merchant.color,
            website_url: merchant.website_url,
            logo_url: merchant.display_logo_url(family: current_resource_owner.family, proxy: true),
            created_at: merchant.created_at,
            updated_at: merchant.updated_at
          }
        end

        def normalized_header(headers, *candidates)
          normalized_map = headers.to_h { |h| [ normalize(h), h ] }
          candidates.each do |candidate|
            header = normalized_map[normalize(candidate)]
            return header if header.present?
          end
          nil
        end

        def normalize(str)
          str.to_s.strip.downcase.gsub(/\*/, "").gsub(/[\s_-]+/, "_")
        end
    end
  end
end
