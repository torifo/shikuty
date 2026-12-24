class Municipality < ApplicationRecord
  self.table_name = "municipalities"

  scope :by_prefecture, ->(code) { where(prefecture_code: code) }
  scope :ordered, -> { order(:code) }
  # 地図の形は返事に使わず、1 件で数十 KB あるので読まない
  scope :without_shapes, -> { select(column_names - %w[geom geom_simplified]) }

  def self.distinct_prefectures
    select(:prefecture_code, :prefecture_name)
      .distinct
      .order(:prefecture_code)
  end
end
