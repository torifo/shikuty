# シクティ - 日本地図ジグソーパズル

<p align="center">
  <img src="apps/web/public/favicon.svg" alt="シクティのマーク。47 都道府県を県境で離した日本地図" width="96">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white" alt="Vite">
  <img src="https://img.shields.io/badge/D3.js-F9A03C?style=for-the-badge&logo=d3&logoColor=white" alt="D3.js">
  <img src="https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white" alt="Docker">
</p>

47都道府県・市区町村・地方のレベルで遊べる、日本地図のジグソーパズル。昔の市町村のピースで今の市を組んだり、1920年からの市町村の合併を時間の流れで見たりもできる。

**遊ぶ**: https://shikuty.opus.riumu.net

**45 秒の紹介動画**: [縦長](docs/video/shikuty-45.mp4) ・ [横長](docs/video/shikuty-45-pc.mp4)

<p align="center">
  <img src="docs/images/play-pc.webp" alt="PC で近畿地方を組んでいる途中の画面。置いたピースに地形と市町村の名前が出て、右にまだ置いていないピースが並ぶ" width="820">
</p>

| 市区町村を置く | 昔の村で今の市を組む | 時代を追う |
|:---:|:---:|:---:|
| <img src="docs/images/play.webp" alt="スマホで滋賀県を組んでいる途中の画面。琵琶湖と国道が見える" width="250"> | <img src="docs/images/past-city.webp" alt="1950年の村のピースで、今の松本市を組んでいる途中の画面" width="250"> | <img src="docs/images/time.webp" alt="1955年の全国の市町村の境目と、年ごとの市町村の数の棒" width="250"> |

## 遊び方

| レベル | 内容 | ピース数 |
|---|---|---|
| 47都道府県 | 全国の地図に都道府県を置く | 47 |
| 市区町村 | 選んだ都道府県に市区町村を置く | 15〜185 |
| 政令市の区 | 20 の政令指定都市から選んで区を置く | 3〜24 |
| 地方 | 8地方から選んで市区町村を置く | 95〜316 |
| 今の市 | 1950年・2000年の地図で、昔の市町村を置いて今の 1 つの市を組む | 2〜70 |

- **置き方**: ドラッグ、タップ、キーボード。正しい場所の近くで離すとはまり、それ以外の所にも置きっぱなしにできる。置きっぱなしのピースどうしは、隣どうしを正しく並べるとくっつき、塊のまま運べる
- **探す**: 名前で探せる。地方の地図は都道府県で、北海道は地域（石狩・十勝など）で絞り込め、絞り込んだ範囲を地図の上で囲む
- **難易度**: EASY・NORMAL・HARD の 3 つ。境界線・名前・方角の手がかりが変わる。ヒントは EASY が場所をピンポイントで、NORMAL が正解のあたりの範囲で、HARD が「ここではない」所で示す
- **1枚ずつ**: ピースを 1 枚ずつ出し、置くか「パス」で次へ。山を一周すると知らせる。途中でいつでも、全部から選ぶ遊び方と切り替えられる
- **制限時間**: 5〜30 分から選ぶ。時間切れになったら、そこで終えるか、続けて最後まで測るかを選べる
- **地図**: 置いたピースに、標高から作った地形と国道が出る。湖は水として描き、離島は本来の位置と縮尺のまま
- **時代を追う**: 1920年から2026年まで、合併で市区町村の境目が消えていく様子を再生する
- **都道府県ランキング**: 市区町村の数と、1920年から減った数で都道府県を並べる。押した都道府県の地図ですぐ遊べる
- **場所当てクイズ**: 「松本市はどこ？」に地図を押して答える 10 問。都道府県・市区町村・地方・政令市の区のどの地図でも出る。まちがえた所だけのやり直しもできる
- **都道府県ごとのページ**: [47 都道府県の一覧](https://shikuty.opus.riumu.net/pref/)から、市区町村の地図・読み方・1950年の市区町村、政令市の区の読み方を見られる。白地図の印刷もできる
- **記録**: 途中の盤面・自己ベスト・制覇した都道府県と地方は、端末の中に残る。地方ごとの地図で制覇した県とまだの県が見え、そこから始められる
- **結果を送る**: 完成の画面から送れる。スマホは組み上がった地図の絵を付けて共有の画面を、PC は X の投稿画面を開く
- **ホーム画面に置く**: スマホのホーム画面や PC に追加して、アプリのように開ける

## 技術

| | |
|---|---|
| 画面 | Vite・TypeScript・D3.js v7・topojson-client（地図データも同梱する静的サイト） |
| 地図データ | Node.js・mapshaper・Python（uv） |
| 本番 | Docker・nginx |

`apps/api` に Rails 7.2 と PostGIS の API もあるが、画面は使っておらず、本番でも動かしていない。

## 手元で動かす

Node.js v22.12 以上が要る。

```bash
cd apps/web
npm install
npm run dev     # → http://localhost:5180
npm test
```

## 構成

```
shikuty/
├── apps/web/         # 画面と、同梱する地図データ。都道府県ごとのページは pref-pages.ts がビルドで作る
├── apps/api/         # Rails の API（画面は使っていない）
├── data-pipeline/    # 地図データを作る道具
└── docs/             # 文書と、README の画像・動画
```

- [地図データの作り方](docs/map-data.md)
- [本番への出し方](docs/deploy.md)
- [次にやること](docs/next-version-draft.md)
- [リリース履歴](CHANGELOG.md)
- [API](apps/api/README.md)

## データの出典

- [国土数値情報 行政区域データ (N03)](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-2026.html) — 画面は 2026年版と、1920〜2006年の 7 つの版。API は 2024年版
  - 国土交通省 国土政策局 国土情報課 提供
  - ライセンス: [国土数値情報利用規約](https://nlftp.mlit.go.jp/ksj/other/agreement.html)
- [国土地理院 標高タイル（基盤地図情報数値標高モデル）](https://maps.gsi.go.jp/development/ichiran.html#dem) — 地形と湖
- [国土地理院最適化ベクトルタイル](https://github.com/gsi-cyberjapan/optimal_bvmap) — 国道
- [総務省 全国地方公共団体コード](https://www.soumu.go.jp/denshijiti/code.html) — よみがな
- [総務省 市町村数の変遷](https://www.soumu.go.jp/gapei/gapei2.html) — 「時代を追う」の市町村の数
- [気象庁 全国の細分区域](https://www.jma.go.jp/jma/kishou/know/saibun/) — 制覇で解放される絞り込みの地域。加工して使用
- [Wikidata](https://www.wikidata.org/)（CC0） — 昔の市町村のよみがな、合併の日付の一部

## ライセンス

© 2026 torifo. All rights reserved.

無断での利用・改変・再配布はできません。2026年12月23日までに MIT License で公開した版には、その版のライセンスがそのまま適用されます。

### 年代別の地図データ

市町村の形のデータ（`apps/web/src/maps/<年>/*.json` と `apps/web/src/maps/time/*.json`）は、出典を書けば誰でも使える。直したものを配ることも、商用で使うこともできる。

> 「国土数値情報（行政区域データ）」（国土交通省）（https://nlftp.mlit.go.jp/ksj/ ）を加工して作成（シクティ／torifo）

1920〜2006年の版は国土数値情報の[「商用可」の条件](https://nlftp.mlit.go.jp/ksj/other/agreement_02.html)、2026年版は CC BY 4.0 で、配り直すときはその条件も一緒に伝える。画面用に細かい形を省いているので、正確な境界が要るときは[元のデータ](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-2026.html)か、CODH の[歴史的行政区域データセット](https://geoshape.ex.nii.ac.jp/city/)を使う。

昔の市町村の読みと、今のどの市区町村に当たるかの表は、[kyushichoson](https://github.com/torifo/kyushichoson) で CSV にして配っている。

そのほかの地図データ（地形・国道・湖など）と `data-pipeline/data/ref/` は、上の出典を加工したもので、それぞれの利用条件に従う。
