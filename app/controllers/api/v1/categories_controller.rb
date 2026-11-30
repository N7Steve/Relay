# frozen_string_literal: true

class Api::V1::CategoriesController < Api::V1::BaseController
  include Pagy::Backend

  before_action :ensure_read_scope, only: %i[index show]
  before_action :ensure_write_scope, only: %i[create update destroy merge bootstrap]
  before_action :require_api_family_admin!, only: %i[create update destroy merge bootstrap]
  before_action :set_category, only: %i[show update destroy]

  def index
    family = current_resource_owner.family
    categories_query = family.categories.includes(:parent, :subcategories).alphabetically

    # Apply filters
    categories_query = apply_filters(categories_query)

    # Handle pagination with Pagy
    @pagy, @categories = pagy(
      categories_query,
      page: safe_page_param,
      limit: safe_per_page_param
    )

    @per_page = safe_per_page_param

    render :index
  rescue => e
    Rails.logger.error "CategoriesController#index error: #{e.message}"
    Rails.logger.error e.backtrace.join("\n")

    render json: {
      error: "internal_server_error",
      message: "An unexpected error occurred"
    }, status: :internal_server_error
  end

  def show
    render :show
  rescue => e
    Rails.logger.error "CategoriesController#show error: #{e.message}"
    Rails.logger.error e.backtrace.join("\n")

    render json: {
      error: "internal_server_error",
      message: "An unexpected error occurred"
    }, status: :internal_server_error
  end

  def create
    family = current_resource_owner.family
    attrs = category_params

    if attrs[:parent_id].present? && !family.categories.exists?(id: attrs[:parent_id])
      return render json: {
        error: "unprocessable_entity",
        message: "Parent must be a category in your family"
      }, status: :unprocessable_entity
    end

    @category = family.categories.new(attrs)
    @category.lucide_icon = Category.suggested_icon(@category.name) if @category.lucide_icon.blank?

    if @category.save
      render :show, status: :created
    else
      render json: {
        error: "unprocessable_entity",
        message: @category.errors.full_messages.join(", ")
      }, status: :unprocessable_entity
    end
  end

  # Same rules as the classic form: a parent must be a root of this family,
  # and a category with subcategories cannot become a subcategory itself.
  def update
    attrs = category_params

    if attrs.key?(:parent_id) && attrs[:parent_id].present?
      parent = current_resource_owner.family.categories.find_by(id: attrs[:parent_id])
      if parent.nil? || parent.id == @category.id
        return render json: {
          error: "unprocessable_entity",
          message: "Parent must be another category in your family"
        }, status: :unprocessable_entity
      end
    end

    if @category.update(attrs)
      render :show
    else
      render json: {
        error: "unprocessable_entity",
        message: @category.errors.full_messages.join(", ")
      }, status: :unprocessable_entity
    end
  end

  # Moves the category's transactions and scheduled payments to the
  # replacement (or leaves them uncategorized) and deletes it, as classic
  # Category::DeletionsController does.
  def destroy
    replacement = nil
    if params[:replacement_id].present?
      replacement = current_resource_owner.family.categories.find_by(id: params[:replacement_id])
      if replacement.nil? || replacement.id == @category.id
        return render json: {
          error: "unprocessable_entity",
          message: "Replacement must be another category in your family"
        }, status: :unprocessable_entity
      end
    end

    @category.replace_and_destroy!(replacement)
    head :no_content
  end

  def merge
    family = current_resource_owner.family
    source_ids = Array(params[:source_ids]).map(&:to_s)
    target = family.categories.find_by(id: params[:target_id])

    if target.nil?
      return render json: { error: "unprocessable_entity", message: "Target category not found" }, status: :unprocessable_entity
    end
    if source_ids.include?(target.id)
      return render json: { error: "unprocessable_entity", message: "The target cannot also be a source" }, status: :unprocessable_entity
    end

    sources = family.categories.where(id: source_ids)
    if sources.empty?
      return render json: { error: "unprocessable_entity", message: "Choose at least one category to merge" }, status: :unprocessable_entity
    end

    merger = Category::Merger.new(family: family, target_category: target, source_categories: sources)
    unless merger.merge!
      return render json: { error: "unprocessable_entity", message: "No categories were merged" }, status: :unprocessable_entity
    end

    render json: { merged_count: merger.merged_count, target_id: target.id }
  rescue Category::Merger::UnauthorizedCategoryError, ActiveRecord::RecordInvalid, ActiveRecord::RecordNotDestroyed => e
    record = e.respond_to?(:record) ? e.record : nil
    render json: {
      error: "unprocessable_entity",
      message: record&.errors&.full_messages&.to_sentence.presence || e.message
    }, status: :unprocessable_entity
  end

  # Restores the default categories that are missing (existing ones are kept).
  def bootstrap
    family = current_resource_owner.family
    before = family.categories.count
    family.categories.bootstrap!
    render json: { created_count: family.categories.count - before }
  end

  private

    def set_category
      family = current_resource_owner.family
      @category = family.categories.includes(:parent, :subcategories).find(params[:id])
    rescue ActiveRecord::RecordNotFound
      render json: {
        error: "not_found",
        message: "Category not found"
      }, status: :not_found
    end

    def ensure_read_scope
      authorize_scope!(:read)
    end

    def ensure_write_scope
      authorize_scope!(:read_write)
    end

    def category_params
      permitted = params.require(:category).permit(:name, :color, :icon, :parent_id)
      icon = permitted.delete(:icon)
      permitted[:lucide_icon] = icon if icon.present?
      permitted
    end

    def apply_filters(query)
      # Filter for root categories only (no parent)
      if params[:roots_only].present? && ActiveModel::Type::Boolean.new.cast(params[:roots_only])
        query = query.roots
      end

      # Filter by parent_id
      if params[:parent_id].present?
        query = query.where(parent_id: params[:parent_id])
      end

      query
    end

    def safe_page_param
      page = params[:page].to_i
      page > 0 ? page : 1
    end

    def safe_per_page_param
      per_page = params[:per_page].to_i

      case per_page
      when 1..100
        per_page
      else
        25
      end
    end
end
