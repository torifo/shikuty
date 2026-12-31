# 本番への出し方

本番は VPS の Docker で動いている。

## コンテナレジストリ

```
ghcr.io/torifo/shikuty-web   # Nginx（静的配信）
ghcr.io/torifo/shikuty-api   # Rails API
```

## Web のビルド＆デプロイ

VPS ではビルドしない。手元で amd64 向けに作り、レジストリを通さず VPS に直接送る。

```bash
docker build --platform linux/amd64 -t ghcr.io/torifo/shikuty-web:latest -t ghcr.io/torifo/shikuty-web:vX.Y.Z apps/web

# 手元から送る。版のタグも一緒に送ると VPS に残り、戻すときはそのタグを latest に付け直して up する
docker save ghcr.io/torifo/shikuty-web:latest ghcr.io/torifo/shikuty-web:vX.Y.Z | gzip | ssh <VPS> 'gunzip | docker load'

# VPS の compose のフォルダーで入れ替える
docker compose -f docker-compose.prod.yml up -d --no-deps --no-build --pull never web
```

出す前の確認は、開発サーバーではなく `npm run build` したもの（`npm run preview`）で行う。CSS を縮める処理で値の書き方が変わるため。

出したあとは、検索エンジンが読むものを確かめる。

```bash
curl -sI https://shikuty.opus.riumu.net/pref/nagano | grep -iE '^(HTTP|location)'   # 301 と、location: /pref/nagano/（http:// が付かない）
curl -s https://shikuty.opus.riumu.net/sitemap.xml | grep -c '<loc>'                  # 49
curl -s https://shikuty.opus.riumu.net/robots.txt                                     # Sitemap: の行がある
```

ページを増やしたときは、Google Search Console（`riumu.net`）でサイトマップ `https://shikuty.opus.riumu.net/sitemap.xml` を送り、`/pref/` を「URL 検査」から登録のリクエストに出す。

## API のビルド＆デプロイ

画面が使わないので、2026年12月25日から本番では動かしていない（データは `shikuty_pgdata_prod` に残してある）。動かすときは `docker compose -f docker-compose.prod.yml --profile api up -d api`。部品の更新の自動 PR も止めてあるので、動かす前に Rails 8 へ上げる（7.2 はサポートが終わっていて、残っている弱点は 8 でしか直らない）。

出し方は Web と同じで、`apps/api` から `ghcr.io/torifo/shikuty-api` を作って送り、`api` を入れ替える。Ruby の版は `.ruby-version` と `Dockerfile` の 2 か所をそろえる。

## インフラ構成

```
Internet
  └── nginx-proxy + acme-companion (Let's Encrypt)
        └── shikuty-web  (Nginx 静的配信)

ふだんは動かさない（動かしても外に出さない）
  shikuty-api  (Rails API)
    └── shikuty-db-prod (PostGIS 16-3.5)
```

API が返す TopoJSON は VPS の `/opt/shikuty/data/topojson/` に置き、API のコンテナに読み取り専用でつなぐ。
