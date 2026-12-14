# シクティ - 日本地図ジグソーパズル

47都道府県・市区町村・地方の3つのレベルで遊べる、日本地図のジグソーパズル。

**ライブデモ**: https://shikuty.opus.riumu.net

---

## 機能

| レベル | 内容 | ピース数 |
|--------|------|---------|
| **47都道府県** | 47都道府県を日本地図に置く | 47 |
| **市区町村** | 都道府県を選び、市区町村を置く | 15〜185 |
| **地方** | 8地方から選び、市区町村を置く | 95〜316 |

- **置き方は3つ**: ドラッグ、タップで選んで地図をタップ、キーボード（矢印と Enter）
- **置きっぱなしにできる**: 正しい場所の近くで離すとはまり、それ以外はその場に残る。あとでつかんで動かせて、「片付ける」でトレイに戻せる
- **難易度**: EASY は中の境界線が見え、置いた場所から方角を教える。NORMAL は外側の形だけ。HARD はピースの名前も出ない
- **トレイ**: まだ置いていないピースを重ならないように並べる。EASY は北から順、NORMAL は50音順、HARD は順不同。60ピースを超える地図では名前・よみがなで探せる
- **地名**: 引きでは地方名や県名、寄ると市区町村名に切り替わる。文字どうしは重ならない。「かな」でひらがなに切り替え
- **ヒント**: 正しい場所の輪郭が光り、小さい場所には自動で寄る
- **つづきから**: 1ピース置くごとに端末の中へ保存。自己ベストと、制覇した都道府県・地方も残る
- **眺める**: 完成した地図で名前とよみがなを確かめられる
- 政令市は区に割らず、1 市 1 ピース
- 離島は本来の位置・縮尺で遊べる。東京・鹿児島・沖縄・関東・九州は本土側から始まり、「全体」または 0 キーで離島まで見渡せる。もう一度押すと本土側に戻る

---

## 技術スタック

| レイヤー | 技術 |
|---------|------|
| フロントエンド | Vite + TypeScript + D3.js v7 + topojson-client（地図データも同梱する静的サイト） |
| API | Ruby on Rails 7.2 (API mode) + blueprinter（画面からは使っていない） |
| DB | PostGIS 16-3.5 (Docker) |
| データパイプライン | Python 3.10 + mapshaper + Node.js |
| インフラ | Docker + GHCR + nginx-proxy + Let's Encrypt |

---

## プロジェクト構成

```
shikuty/
├── apps/
│   ├── api/                  # Rails 7.2 API サーバー
│   │   ├── app/
│   │   │   ├── controllers/api/v1/
│   │   │   │   ├── prefectures_controller.rb
│   │   │   │   ├── municipalities_controller.rb
│   │   │   │   └── topojson/files_controller.rb
│   │   │   └── models/
│   │   │       └── municipality.rb  # PostGIS geometry
│   │   └── Dockerfile
│   └── web/                  # フロントエンド (Vite + TypeScript)
│       ├── src/
│       │   ├── main.ts          # 画面の行き来（hash ルート）
│       │   ├── home.ts          # ホーム
│       │   ├── play.ts          # 遊ぶ画面
│       │   ├── look.ts          # 完成した地図を眺める画面
│       │   ├── map-view.ts      # 地図の描画・ズーム・地名
│       │   ├── tray.ts          # ピースの置き場
│       │   ├── rules.ts         # 判定・並び・時間（DOM に触らない）
│       │   ├── store.ts         # 端末内の保存
│       │   └── maps/<年>/       # home.json、遊ぶ地図、catalog.json
│       │       └── relief/<id>/ # 陸のある升の x_y_w_h.webp
│       └── Dockerfile
├── data-pipeline/            # 国土数値情報 → TopoJSON 変換
│   ├── scripts/
│   │   ├── 01_download.py
│   │   ├── 02_clean_boundaries.py
│   │   ├── 03_simplify.py       # mapshaper Visvalingam
│   │   ├── 04_elevation_stats.py
│   │   ├── 05_export.py
│   │   ├── 06_load_postgis.py
│   │   ├── 07_topojson_convert.sh
│   │   ├── 08_validate.py
│   │   ├── build_web_maps.mjs   # 画面用の地図データを作る
│   │   ├── relief_lib.py        # 地図の座標・陸のある升・標高タイル
│   │   ├── fetch_dem.py         # 標高タイルを取る
│   │   ├── build_relief.py      # 標高の絵を作る
│   │   └── patch_yomigana.py    # API 用 TopoJSON によみがなを付ける
│   └── data/
│       ├── ref/                 # 参照データ（政令市区名・よみがな 169件）
│       └── output/topojson/     # 生成済みTopoJSON
├── docs/                     # 設計ドキュメント
├── docker-compose.yml        # 開発環境
└── docker-compose.prod.yml   # 本番環境
```

---

## セットアップ

### 前提条件

- Ruby 3.3.8（rbenv推奨）
- Node.js v22
- Python 3.10
- Docker（PostGIS用）

### 開発環境の起動

```bash
cd apps/web
npm install
npm run dev
# → http://localhost:5180
npm test
```

API を動かすときだけ、PostGIS（`docker compose up -d`、port 54321）と `apps/api` の `bundle install && bin/rails db:setup && bin/rails server` が要る。画面は API なしで動く。

---

## 地図データ

画面用の地図は、国土数値情報 N03（行政区域）の GeoJSON から 1 本のスクリプトで作る。

```bash
cd data-pipeline
npm ci
node scripts/build_web_maps.mjs <N03-20260101.geojson のパス> 2026
# → apps/web/src/maps/2026/{home,japan,region-1..8,pref-01..47}.json と catalog.json
```

- 元データは [国土数値情報 N03](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-2026.html) の 2026年1月1日時点。よみがな（`data/ref/municipality_yomi.json`）は総務省「全国地方公共団体コード」（2024年1月1日時点の団体）から作成し、表に無い北方領土の6村は手で足した
- `view` は離島を含む地図の幅・高さ。`frame` がある地図は本土側の長辺を 1000 とし、ほかは全体の長辺を 1000 とする。原点は全体の左上で、`merc`（左端 X・上端 Y・倍率）から Web メルカトルに戻せる
- ピースは基準の長辺の約 1/2500 より細かい凹凸を省き、長辺の 1/600 四方を目安に小さな島を省く。東京都では沖ノ鳥島・南鳥島・火山列島を省く。離島も本土と同じ縮尺で、広い地図の遠方の周辺陸地は粗く描く
- トップ専用の `home.json` だけは沖縄を左上の無記名の枠に 1.25 倍で置く。遊べる地図の一覧 `catalog.json` には含めない
- 「所属未定地」はピースにせず、まわりの陸地として描く
- 政令市の区は 1 つの市にまとめる。同じ名前の町村が同じ地図にあるときだけ、県名か郡名（`of`）を添える
- `groups` は引きで見たときの名前。全国は地方名（中部は北陸・甲信・東海に分ける）、地方の地図は県名
- 年ごとにフォルダーを分けている。別の年の N03 を渡せばその年の地図が増え、地図が 2 年分以上あるとホームで年を選べる
- 年の足し方：`node scripts/build_web_maps.mjs <N03 ...> 2000 --now=<今の N03> --date=2000年10月1日`。県ごとのファイルしか無い年は 47 本を並べて渡す（shp の文字コードは `--encoding=shiftjis`）
- `--now` を付けると、昔の自治体が今のどの市区町村といちばん広く重なるかを `to`（今のコード）と `now`（名前が違うときの今の名前）に入れ、画面で「今の〇〇市」を添える。よみがなが無い昔の自治体は漢字のままで、スクリプトが一覧を出す
- 昔の年には「今の市」の遊びが出る。今の 1 つの市に入る昔の市町村だけを県の地図から切り出し（`maps.ts` の `cropCity`）、完成すると昔の境界が消える。2 つ以上の市町村からできた市が `catalog.json` に `city-<今のコード>` で入る
- 昔の市町村の読みは `data/ref/past_yomi.json`。[Wikidata](https://www.wikidata.org/)（CC0）の「廃止された市町村」を県・郡・名前で突き合わせ、残りは今の名前や同じ郡の読みから補った。確かでないもの（1950年の 828）は漢字のまま
- 県をまたいで合併した町村は、合併先の県のファイルの `context` に `to` を持って入る（「今の市」に切り出すとピースになる）
- 1 枚 320 ピースを超える地図は出さない（県の地図は「今の市」の元になるので、ファイルだけ作る）。昔の年の地方の地図は作らない
- 1960年代までの版は、無くなった市町村のコードが「県＋000」だけなので、県＋郡名＋市町村名を ID にする

### 標高の絵（ピースの中の地形）

置いたピースには、国土地理院の標高から作った絵（標高の色・北西からの陰影・等高線）が出る。絵が無い地図、読み込み前、読み込みに失敗したときは今までの色のまま。

```bash
cd data-pipeline
uv run scripts/fetch_dem.py --dry-run                              # 必要なタイルの枚数と見込みの大きさだけ出す（通信しない）
uv run scripts/fetch_dem.py --out data/dem                         # タイルを取る（逐次・1 秒間隔。ある物は飛ばす）
uv run scripts/build_relief.py --dem data/dem                      # apps/web/src/maps/2026/relief/<id>/<x>_<y>_<w>_<h>.webp を作る
uv run scripts/build_relief.py --synthetic --out /tmp/relief       # 合成の標高で見た目だけ確かめる（コミットしない）
uv run --with pytest --with pillow --with numpy pytest --noconftest tests/test_relief.py
```

- 標高は国土地理院の標高タイル `dem_png`（基盤地図情報数値標高モデル 10m メッシュ、ズーム 1〜14、PNG 256×256 で 1 枚約 100KB）。画素値 `R*65536+G*256+B` を 2^23 で符号付きにして 0.01 倍が標高（m）で、`(128,0,0)` は無効値
- 地図の `merc` で Web メルカトルに戻して標高を引く。`frame` の左上（無ければ原点）を整数座標にそろえ、1000 × 1000 の升に分ける。トップ専用地図は対象外
- 陸のある升だけ、陸の外接枠に 2px の余白を付けて切る。1 座標は 2px、海は透明。陰影と等高線は余白の外まで計算してから切り出す。等高線の間隔は地図ごとに 100・200・500m、WebP は 1 枚 300KB 以内
- 地図には絵を 1 枚だけ敷き、陸の形で切り抜く。まだ置いていない所は紙の色のふた（`.covers`）で隠し、置いたらふたを外す。ピースごとに絵を貼ると、316 ピースの関東で 1 コマ 45ms かかった（今の作りは 17ms）
- トレイ・置きっぱなし・ドラッグ中のゴーストは `pattern` で塗る。どちらもピースの色を 20% 重ねて、平野でも隣と見分けられるようにしている
- 絵は 2026年の地図の 1 組だけ。`relief/index.json` に各地図の `merc` があり、昔の年の地図と「今の市」には位置と倍率を合わせて使う（`relief.ts`）
- 利用の決まり：出典は「地理院タイル（標高タイル（基盤地図情報数値標高モデル））を加工して作成」と書く（国土地理院コンテンツ利用規約）。出典はホームのいちばん下に出る。大量取得についての決まりは標高タイルの公式ページには書かれていないので、道具は 1 枚ずつ・間隔を空けて取り、手元に保存して二度取らないようにしている
- 公式ページ：[標高タイル一覧](https://maps.gsi.go.jp/development/ichiran.html#dem)、[標高タイルの詳細仕様](https://maps.gsi.go.jp/development/demtile.html)

### 「時代を追う」の地図

```bash
cd data-pipeline
# 地図の元（1 回だけ。N03 は県ごとの 47 本を並べて渡す）
node scripts/build_web_maps.mjs <N03-1920 の .shp ...> 1920 --base --encoding=shiftjis
node scripts/build_time_maps.mjs   # → apps/web/src/maps/time/<年>.json（8 年分で 20 秒ほど）
```

- 全国を市区町村の細かさで 1 年 1 枚にする。元は `build_web_maps.mjs` が作る `data/interim/base-<年>.msx`。1920・1950・1955・1960・2000・2005・2006・2026年の 8 枚。2005年・2006年の版の中身は、実際には 2006年1月1日と 4月1日の時点（無くなった日の分かる市町村の残り方から確かめた）
- 各ピースの `x` は、次の年の地図でいちばん広く重なる市区町村の番号。`x` が同じ隣どうしの境目を、その間に消えた境目として扱う（`time-map.ts`）
- `d` は市町村が無くなった月、`s` はできた月（`data/ref/founded.json`、Wikidata）。名前は、両方の遅いほうで次に変わる（淀橋町は 1932年に無くなり、新宿区は 1947年から）。`d` は1920年の版の「行政区域変更年月日」を同じ場所の同じ名前に引き継ぐ。1920年より後にできた市町村は `data/ref/dissolved.json`（Wikidata、CC0）で埋める。公式の日付と比べられた 1960年以降の分は、同じ場所どうしならほぼ全部が日まで一致した
- 日付の無い 138 か所は、総務省の市町村の数が減った分だけ消していく（`time-rules.ts`）
- その年の版に無い島は、近い年の形で埋める（1950年の奄美、1955・1960年の沖縄、2000年代の北方領土）
- 描画は canvas を 5 枚重ねる。再生中に毎フレーム描くのは光だけ

`scripts/01〜08` と `patch_yomigana.py` は、API（PostGIS と `/api/v1/topojson`）のデータを作るためのもの。こちらは 2024年版のまま。

---

## API エンドポイント

```
GET /api/v1/prefectures                 # 都道府県一覧
GET /api/v1/prefectures/:code           # 都道府県詳細

GET /api/v1/municipalities              # 市区町村一覧（?prefecture_code=XX）
GET /api/v1/municipalities/:code        # 市区町村詳細

GET /api/v1/topojson/japan              # 全国TopoJSON
GET /api/v1/topojson/prefectures        # 47都道府県TopoJSON
GET /api/v1/topojson/prefectures/:code  # 都道府県別TopoJSON
```

---

## データベーススキーマ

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

---

## リリース履歴

Dockerイメージタグ（`ghcr.io/torifo/shikuty-web`）と対応する機能を記載します。

### v1.8.0 — 本当の日付で時代を追う（現在）

- 「時代を追う」の始まりを 1920年にし、地図のある年を 3 つから 8 つに増やした。合併した 3,769 か所のうち 3,631 か所（96%）の境目が、実際に合併した月に消える
- 場所を押したときの名前の移り変わりに、その名前になった年を添えた
- 再生は、減り方の大きい時期をゆっくり見せる（全部で約 19 秒）。キーボードでも県や場所を選べる

### v1.7.0 — 時代を追う

- 全国の市区町村の境目が、1950年から 2026年へ時間とともに消えていく画面を足した。横の時間軸は年ごとの市町村の数の棒で、再生するか、指でこすって動かす
- 県を押すとその県だけになり、場所を押すと名前の移り変わり（錦部村 → 四賀村 → 松本市）が出る

### v1.6.0 — 本物の地形

- 置いたピースに、国土地理院の標高から作った地形（標高の色・陰影・等高線）が出る。1950年・2000年の地図と「今の市」にも同じ地形が出て、昔の村と谷や平野の関係が見える
- 地方の地図に県境の線を足した（EASY と完成したあと、完成した地図で見るとき）
- 全国の完成した地図で県を押すと、その県の市区町村の地図に移る。1950年の市町村が多い 9 県も、見るだけなら開ける

### v1.5.0 — 昔の市町村で組む

- 1950年版（10,509 市町村）と 2000年版（3,255 市町村）を追加。今の 1 つの市を、昔の市町村のピースで組む「今の市」レベル（1950年は 1,267、2000年は 589）。完成すると昔の境界が消えて今の形になり、ボタンで見比べられる
- 難易度の表記を EASY・NORMAL・HARD にした
- ヒントの場所が下のボタンに隠れるときは、見える所へ動かす。形の中心がふちに近いピースも、光った所を押せば置ける
- 開きっぱなしのタブに古い版が残らないよう、ホームで新しい版に読み直す

### v1.4.0 — 離島を本来の位置に

- 遊ぶ地図と完成した地図で、離島を別枠に寄せるのをやめ、本来の位置・同じ縮尺にした（全国・東京・鹿児島・沖縄・関東・九州）。最初は本土側が画面に収まり、「全体」で離島まで見える
- トップの地図は沖縄を左上に置いたまま、「沖縄県」の文字を消した
- キーボードで拡大すると、十字の所を中心に拡大する

### v1.3.0 — 標高と年代の土台

- 年代を選ぶ仕組みを追加。地図が 2 年分以上あるとホームと完成した地図で年を選べ、昔の市区町村には今の市区町村名を添える。いま入っているのは 2026年版だけ
- ピースの中に標高の色・陰影・等高線を描く仕組みを追加。絵はまだ入っていないので、今までの色のまま
- 完成したあとに次の地図やホームへ移ってから戻ると、完成済みの地図が始め直しになっていたのを修正

### v1.2.0 — 置きっぱなし・地名・制覇

- 盤面にピースを置きっぱなしにできる。「まちがい」を数えるのをやめた
- 政令市を 1 市 1 ピースにまとめた（1,898 → 1,747 ピース）
- 引きでは地方名・県名、寄ると市区町村名。全部の地図で文字が重ならない
- 小さいピースが隣に置いても正解になっていた判定を、ピースの大きさに合わせた
- 中の境界線は「簡単」だけにし、初期値を「普通」にした
- 制覇した都道府県・地方と、地方ごとの進み具合をホームに表示

### v1.1.0 — タイトルとレベルの見せ方

- タイトルを「日本地図ジグソーパズル」にし、その下に地方・47都道府県・市区町村のレベルを並べた。年代版は「準備中」と表示

### v1.0.0 — 地図と画面の作り直し

- 地図を 2026年版の N03 から作り直し。1ピースの輪郭が真ん中の値で 11 点しかなかったのを細かくし、横に伸びていた形も直した
- 抜けていた利島村・青ヶ島村・姫島村・粟国村・渡名喜村を追加。浜松市の3区と大阪市の2区に区の名前が出ていなかったのを修正
- よみがなを全市区町村に付け、大阪市・京都市の15区で間違っていたよみを修正
- トレイ・タップで置く・キーボード・つづきから・自己ベスト・ブラウザの戻るに対応
- 画面が API を使わない静的サイトになった

### v0.3.2 — 地図選択UI
`df15483`

- 地方・都道府県選択画面に「地図」「一覧」タブを追加
- 地方マップ: 8地方を色分け表示、ホバーで地方全体をハイライト
- 都道府県マップ: ホバーツールチップ、クリックで即選択
- TopoJSONをキャッシュしタブ切替時の再取得を防止
- グリッド一覧は従来どおり「一覧」タブで引き続き利用可能

### v0.3.1 — ラベルフォントサイズ修正
`16afcab`

- フォントサイズ算出を `min(pw, ph) × 0.7 / 文字数` に変更
  - 縦長・不整形な都道府県でもはみ出さないよう、バウンディングボックスの短辺基準に統一
- clipPath定義をSVGルートの `<defs>` に移動（ブラウザ互換性対応）

### v0.3.0 — ラベル・よみがな・政令市対応
`a348f63`

- **SVG clipPath**: 配置済みラベルをピース境界内にクリッピング
- **よみがな表示**: ツールチップ・ドラッグバーに「○○（よみがな）」形式で表示
  - 政令市20市・169区分のよみがな辞書を整備（`data/ref/seirei_ward_names.json`）
  - `patch_yomigana.py` でTopoJSONに一括付与（332フィーチャー）
- **政令市の完全名称**: 「北区」→「京都市北区」のように市区名を連結表示
- ゲーム中ツールチップ・完成形プレビューのホバーツールチップにも適用

### v0.2.x — ゲームプレイ機能充実
`009ce56` 〜 `d1b756b`

- **50音順グリッド配置** (`009ce56`): ノーマル・ハードモードのピース初期配置を50音順グリッドに整理
- **完成形プレビュー** (`c956ece`): スポイラー警告付きで挑戦前に完成形を確認可能
- **難易度別初期配置** (`c956ece`): かんたんは地理的位置マッピング、ノーマルはグリッド、ハードはランダム
- **模範解答ボタン** (`c956ece`): ゲーム中にワンクリックで完成形を表示
- **完成形ホバーツールチップ** (`d1b756b`): プレビュー画面でも市区町村名を表示

### v0.1.x — 基盤構築・インフラ整備
`5ef00e2` 〜 `0518b21`

- **Sprint 0** (`5ef00e2`): データパイプライン・Rails API・D3.jsパズル初期実装
- **地形色ラベル** (`f41e363`): 面積ベースの地形色（緑〜茶）・配置時に市区町村名ラベル表示
- **レスポンシブ対応** (`740de9e`): PC / タブレット / スマホ 3段階レイアウト
- **パン&ズーム** (`813ef91`): 離島（小笠原・先島等）対応のためD3 zoom実装
- **本番デプロイ** (`08c54d5`): VPS + nginx-proxy + GHCR によるインフラ整備
- **簡単モードヒント・スマホ名前バー** (`0518b21`): 段階的ゴーストヒント点滅、ドラッグ中名称表示

---

## デプロイ

本番環境は VPS 上で Docker コンテナとして稼働しています。

### コンテナレジストリ

```
ghcr.io/torifo/shikuty-web   # Nginx（静的配信）
ghcr.io/torifo/shikuty-api   # Rails API
```

### Web のビルド＆デプロイ

VPS ではビルドしない。手元で amd64 向けに作り、VPS に直接送る。

```bash
docker build --platform linux/amd64 -t ghcr.io/torifo/shikuty-web:latest -t ghcr.io/torifo/shikuty-web:vX.Y.Z apps/web

# VPS でいまの版に印を付けてから（戻すときはこの印を latest に付け直して up する）
docker tag ghcr.io/torifo/shikuty-web:latest ghcr.io/torifo/shikuty-web:rollback-YYYYMMDD

# 手元から送る
docker save ghcr.io/torifo/shikuty-web:latest | gzip | ssh <VPS> 'gunzip | docker load'

# VPS の compose のフォルダーで入れ替える
docker compose -f docker-compose.prod.yml up -d --no-deps --no-build --pull never web
```

出す前の確認は、開発サーバーではなく `npm run build` したもの（`npx vite preview`）で行う。CSS を縮める処理で値の書き方が変わるため。

### インフラ構成

```
Internet
  └── nginx-proxy + acme-companion (Let's Encrypt)
        ├── shikuty-web  (Nginx 静的配信)
        └── shikuty-api  (Rails API)
              └── shikuty-db-prod (PostGIS 16-3.5)
```

API が返す TopoJSON は VPS の `/opt/shikuty/data/topojson/` に配置し、APIコンテナに読み取り専用でマウントします。

---

## データソース

- [国土数値情報 行政区域データ (N03)](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-2026.html) — 画面は 2026年版、API は 2024年版
  - 国土交通省 国土政策局 国土情報課 提供
  - ライセンス: [国土数値情報利用規約](https://nlftp.mlit.go.jp/ksj/other/agreement.html)
- [総務省 全国地方公共団体コード](https://www.soumu.go.jp/denshijiti/code.html) — よみがな

---

## ライセンス

MIT
