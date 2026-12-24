module Api
  module V1
    class MunicipalitiesController < ApplicationController
      # GET /api/v1/municipalities?prefecture_code=13
      def index
        municipalities = Municipality.without_shapes.ordered

        if params[:prefecture_code].present?
          municipalities = municipalities.by_prefecture(params[:prefecture_code])
        end

        municipalities = municipalities.page(params[:page]).per(params.fetch(:per, 50).to_i.clamp(1, 200))

        render json: MunicipalityBlueprint.render(
          municipalities,
          view: :with_elevation,
          root: :municipalities,
          meta: {
            total: municipalities.total_count,
            page: municipalities.current_page,
            per: municipalities.limit_value
          }
        )
      end

      # GET /api/v1/municipalities/:code
      def show
        municipality = Municipality.without_shapes.find_by!(code: params[:code])

        render json: MunicipalityBlueprint.render(
          municipality,
          view: :with_elevation,
          root: :municipality
        )
      rescue ActiveRecord::RecordNotFound
        render json: { error: "Municipality not found" }, status: :not_found
      end
    end
  end
end
