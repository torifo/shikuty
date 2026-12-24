# シクティの API

市区町村の一覧と TopoJSON を返す Rails 7.2 の API。いまの画面（`apps/web`）は使っていないので、本番では動かしていない。動かしても外には出ない（`apps/web/nginx.conf` が `/api` を渡さない）。データは 2024年版の N03。

## 動かす

リポジトリのいちばん上で PostGIS を立ててから、このフォルダーで動かす。

```bash
docker compose up -d        # PostGIS（port 54321）
cd apps/api
bundle install
bin/rails db:setup
bin/rails server            # → http://localhost:3000/api/v1/prefectures
bundle exec rspec
```

- 市区町村のデータと TopoJSON は `data-pipeline` の `make all` で作る（`scripts/01〜08`）。TopoJSON は `data-pipeline/data/output/topojson/` から読む
- 本番の環境変数の名前は、いちばん上の `.env.example` にある

## エンドポイント

```
GET /api/v1/prefectures                 # 都道府県一覧
GET /api/v1/prefectures/:code           # 都道府県詳細

GET /api/v1/municipalities              # 市区町村一覧（?prefecture_code=XX&page=1&per=50、per は 200 まで）
GET /api/v1/municipalities/:code        # 市区町村詳細

GET /api/v1/topojson/japan              # 全国TopoJSON
GET /api/v1/topojson/prefectures        # 47都道府県TopoJSON
GET /api/v1/topojson/prefectures/:code  # 都道府県別TopoJSON
```

## 表

```sql
CREATE TABLE municipalities (
  code              VARCHAR(6) PRIMARY KEY,  -- 市区町村コード（6桁）
  prefecture_code   VARCHAR(2),
  prefecture_name   VARCHAR(20),
  municipality_name VARCHAR(40),
  full_name         VARCHAR(80),             -- "東京都渋谷区" 形式
  geom              GEOMETRY(MultiPolygon, 4326),  -- PostGIS
  geom_simplified   GEOMETRY(MultiPolygon, 4326),
  area_km2          DECIMAL,
  elevation_min     INTEGER,
  elevation_max     INTEGER,
  elevation_mean    DECIMAL
);
```
