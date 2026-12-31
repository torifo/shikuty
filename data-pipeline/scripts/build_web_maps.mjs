#!/usr/bin/env node
// 使い方: node scripts/build_web_maps.mjs <N03.geojson|.shp ...> <年> [--now=<今の N03.geojson>] [--date=2000年10月1日] [--note=見本]
//   → apps/web/src/maps/<年>/*.json。県ごとのファイルしか無い年は 47 本を並べて渡す（shp の文字コードは --encoding=shiftjis）。
//   --now を付けると、今の市区町村のコードを to、名前が違えば今の名前を now に入れる。今の市の一覧と --date・--note は era.json に入れる。
//   政令市の区の地図（ward-<市のコード>.json）は、今の版（--now なし）のときに一緒に作る。--wards を付けると区の地図だけを作り直し、ほかの地図は触らない。
// Web メルカトルから、本土側（frame が無ければ全体）の長辺を 1000 とする画面座標に直す。merc で元に戻せる。
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { neighbors } from "topojson-client";
import { topology } from "topojson-server";

const run = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MAPSHAPER = join(ROOT, "node_modules/.bin/mapshaper-xl");
const TMP = join(ROOT, "data/interim/web");
const args = process.argv.slice(2);
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const positional = args.filter((a) => !a.startsWith("--"));
const year = positional.at(-1), srcs = positional.slice(0, -1);
if (!srcs.length || !/^\d{4}$/.test(year ?? "")) throw new Error("使い方: build_web_maps.mjs <N03.geojson ...> <年> [--now=<今の N03>]");
const NOW_SRC = opt("now"), ONLY_WARDS = args.includes("--wards");
if (NOW_SRC && ONLY_WARDS) throw new Error("--wards は今の版だけで使う（昔の年は、今の区が無いか区割りが違う）");
const MAX_PIECES = 320;
const encoding = opt("encoding");
const OUT = join(ROOT, "../apps/web/src/maps", year);
const YOMI = JSON.parse(readFileSync(join(ROOT, "data/ref/municipality_yomi.json"), "utf8"));
// 昔の市町村の読み（年 → コードか「県＋郡＋名前」→ よみ）。分からないものは入れない
const PAST_YOMI = JSON.parse(readFileSync(join(ROOT, "data/ref/past_yomi.json"), "utf8"))[year] ?? {};

const REGIONS = [
  ["01"],
  ["02", "03", "04", "05", "06", "07"],
  ["08", "09", "10", "11", "12", "13", "14"],
  ["15", "16", "17", "18", "19", "20", "21", "22", "23"],
  ["24", "25", "26", "27", "28", "29", "30"],
  ["31", "32", "33", "34", "35"],
  ["36", "37", "38", "39"],
  ["40", "41", "42", "43", "44", "45", "46", "47"],
];

// 県・地方の地図では、政令市は区に割らず 1 市 1 ピースにする。区は市ごとの地図（ward-…）で組む
const CITIES = {
  札幌市: "01100", 仙台市: "04100", さいたま市: "11100", 千葉市: "12100", 横浜市: "14100", 川崎市: "14130", 相模原市: "14150",
  新潟市: "15100", 静岡市: "22100", 浜松市: "22130", 名古屋市: "23100", 京都市: "26100", 大阪市: "27100", 堺市: "27140", 神戸市: "28100",
  岡山市: "33100", 広島市: "34100", 北九州市: "40100", 福岡市: "40130", 熊本市: "43100",
};

// 全国の地図を引きで見たときの名前。中部は北陸・甲信・東海に分ける
const AREAS = [
  ["北海道", "ほっかいどう", ["01"]],
  ["東北", "とうほく", ["02", "03", "04", "05", "06", "07"]],
  ["関東", "かんとう", ["08", "09", "10", "11", "12", "13", "14"]],
  ["北陸", "ほくりく", ["15", "16", "17", "18"]],
  ["甲信", "こうしん", ["19", "20"]],
  ["東海", "とうかい", ["21", "22", "23"]],
  ["近畿", "きんき", ["24", "25", "26", "27", "28", "29", "30"]],
  ["中国", "ちゅうごく", ["31", "32", "33", "34", "35"]],
  ["四国", "しこく", ["36", "37", "38", "39"]],
  ["九州", "きゅうしゅう", ["40", "41", "42", "43", "44", "45", "46"]],
  ["沖縄", "おきなわ", ["47"]],
];

// 最初の表示から外す島。ピースは本来の位置・縮尺で描く
const remoteCodes = {
  "13": ["13361", "13362", "13363", "13364", "13381", "13382", "13401", "13402", "13421"],
  "46": ["46304", "46222", "46523", "46524", "46525", "46527", "46529", "46530", "46531", "46532", "46533", "46534", "46535"],
  "47": ["47214", "47375", "47207", "47381", "47382", "47357", "47358"],
};
const FILES = [
  { id: "home", prefs: REGIONS.flat(), byPref: true, dropSouthOf: { prefix: "13", lat: 31 } },
  { id: "japan", prefs: REGIONS.flat(), byPref: true },
  ...REGIONS.map((prefs, i) => ({ id: `region-${i + 1}`, prefs })),
  ...REGIONS.flat().map(p => ({ id: `pref-${p}`, prefs: [p] })),
];

const R = 6378137;
const mx = (lon) => (lon * Math.PI * R) / 180;
const my = (lat) => R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const polysOf = (g) => (!g ? [] : g.type === "Polygon" ? [g.coordinates] : g.coordinates);
function bboxOf(features) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const f of features)
    for (const poly of polysOf(f.geometry))
      for (const [x, y] of poly[0]) {
        b[0] = Math.min(b[0], x);
        b[1] = Math.min(b[1], y);
        b[2] = Math.max(b[2], x);
        b[3] = Math.max(b[3], y);
      }
  return b;
}
const keepPolys = (f, test) => {
  f.geometry = { type: "MultiPolygon", coordinates: polysOf(f.geometry).filter((p) => test(...center(p[0]))) };
};
const center = (ring) => {
  const b = bboxOf([{ geometry: { type: "Polygon", coordinates: [ring] } }]);
  return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
};
const mapCoords = (f, fn) => {
  f.geometry = { type: "MultiPolygon", coordinates: polysOf(f.geometry).map((p) => p.map((r) => r.map(([x, y]) => fn(x, y)))) };
};

const union = (bounds) => [Math.min(...bounds.map(b => b[0])), Math.min(...bounds.map(b => b[1])),
  Math.max(...bounds.map(b => b[2])), Math.max(...bounds.map(b => b[3]))];
const longSide = ([w,s,e,n]) => Math.max(e-w,n-s);
const withinTokyo = (x,y) => x >= mx(136.5) && x <= mx(142.5) && y >= my(26.4);
function around([w,s,e,n], factor) {
  const x = (w+e)/2, y = (s+n)/2, d = Math.max(e-w,n-s)*factor;
  return [x-d,y-d,x+d,y+d];
}
const intersects = ([w,s,e,n]) => `(this.bounds[2] > ${w} && this.bounds[0] < ${e} && this.bounds[3] > ${s} && this.bounds[1] < ${n})`;

// 2024 年版から政令市の区は N03_005、市名は N03_004。それ以前は N03_003 が政令市名で N03_004 が区名
// 1920年の版だけ、N03_005・N03_006 は区の名前でなく「できた日」「無くなった日」
const IS_WARD = `/区$/.test($.properties.N03_005 || '')`;
const WARD_OF_OLD = `(!${IS_WARD} && (${JSON.stringify(CITIES)})[N03_003] && /区$/.test(N03_004))`;
// 1960年代までの版は、無くなった市町村のコードが「県＋000」だけなので、県＋郡名＋市町村名を代わりにする
// 2006年の版は、東京の区の名前が N03_003 に入っている
const NAME = `(N03_004 || (/区$/.test(N03_003 || '') ? N03_003 : ''))`;
// 1920年の版は、別々の町村に同じコードが入っている（淀橋町・四谷区・牛込区・落合村はどれも今の新宿区の 13104）ので、全部を名前の ID にする
const ownCode = (byName) => `(!${NAME} || /未定/.test(N03_004)) ? N03_007.slice(0, 2) + '000' : ${byName} || N03_007.slice(2) == '000' ? N03_007.slice(0, 2) + (N03_003 || '') + N03_004 : N03_007`;
async function base(files, name, wards = false) {
  const path = join(ROOT, `data/interim/base-${name}${wards ? "-wards" : ""}.msx`);
  if (existsSync(path)) return path;
  await run(MAPSHAPER, [
    "12gb", "-i", ...files, ...(files.length > 1 ? ["combine-files"] : []), ...(encoding ? [`encoding=${encoding}`] : []),
    ...(files.length > 1 ? ["-merge-layers"] : []),
    "-each", wards ? `code = N03_004 && !/未定/.test(N03_004) ? N03_007 : N03_007.slice(0, 2) + '000', owner = ${IS_WARD} ? N03_004 : null, pref = N03_001, gun = N03_003, city = ${IS_WARD} ? N03_005 : N03_004, area = N03_002`
      : `code = ${IS_WARD} ? (${JSON.stringify(CITIES)})[N03_004] : ${WARD_OF_OLD} ? (${JSON.stringify(CITIES)})[N03_003] : ${ownCode(name === "1920")}, pref = N03_001, gun = ${WARD_OF_OLD} ? null : N03_003, city = ${WARD_OF_OLD} ? N03_003 : ${NAME}, end = /^\\d{4}-/.test($.properties.N03_006 || '') ? N03_006 : null, area = N03_002 || null`,
    "-dissolve", "code", `copy-fields=pref,gun,city,area,${wards ? "owner" : "end"}`,
    "-proj", "webmercator", "-simplify", "interval=20", "visvalingam", "planar", "keep-shapes", "-clean", "rewind", "-o", path,
  ]);
  if (!existsSync(path)) throw new Error(`${path} を書き出せなかった（Node.js v22 で動かす）`); // mapshaper-xl は失敗しても終了コード 0
  return path;
}

// 昔のピースが、今の版のどの市区町村といちばん広く重なるか（code → { ncode, ncity }）。--now が無いときは空
const NOW = new Map();
async function joinNow(oldBase) {
  const nowBase = await base([NOW_SRC], "now-" + NOW_SRC.split("/").pop());
  const out = join(TMP, "now-join.json");
  // .msx は 1 本ずつしか読めないので、GeoJSON にして並べる
  const [oldJson, nowJson] = [join(TMP, "old.geojson"), join(TMP, "now.geojson")];
  await run(MAPSHAPER, ["8gb", "-i", oldBase, "-o", oldJson, "format=geojson"], { maxBuffer: 1 << 26 });
  await run(MAPSHAPER, ["8gb", "-i", nowBase, "-o", nowJson, "format=geojson"], { maxBuffer: 1 << 26 });
  await run(MAPSHAPER, [
    "8gb", "-i", oldJson, nowJson, "combine-files", "-rename-layers", "old,now",
    "-rename-fields", "ncode=code,ncity=city", "target=now",
    "-filter", "ncode.slice(2) != '000'", "target=now", "-join", "now", "largest-overlap", "fields=ncode,ncity", "target=old",
    "-drop", "geometry", "target=old", "-o", out, "target=old", "format=json",
  ], { maxBuffer: 1 << 26 });
  for (const r of JSON.parse(readFileSync(out, "utf8"))) if (r.ncode) NOW.set(r.code, r);
}
const nowCode = (code) => NOW.get(code)?.ncode ?? code;

async function build(file, basePath, extents) {
  const home = file.id === "home";
  const remote = (code) => home ? code.startsWith("47") : !file.byPref &&
    (file.id === "region-8" && code.startsWith("47") || remoteCodes[code.slice(0,2)]?.includes(code));
  const members = extents.filter(e => file.codes ? file.codes.includes(e.code) : file.prefs.includes(e.code.slice(0,2)) && !e.code.endsWith("000"));
  const framed = !home && members.some(e => remote(nowCode(e.code)));
  const main = union(members.filter(e => !remote(nowCode(e.code)) &&
    !(file.dropSouthOf && e.code.startsWith(file.dropSouthOf.prefix) && e.b[1] < my(file.dropSouthOf.lat)))
    .map(e => file.id === "japan" && e.tokyo ? e.tokyo : e.b));
  const size = longSide(main), fine = Math.max(20, size / 2500);
  const near = intersects(around(main,.95));
  const isPiece = file.codes ? `${JSON.stringify(file.codes)}.indexOf(code) >= 0` : `${JSON.stringify(file.prefs)}.indexOf(code.slice(0,2)) >= 0 && code.slice(2) != '000'`;
  // 県をまたいで今の市に入った昔の町村。この地図ではまわりの陸地だが、「今の市」に切り出すときはピースになる
  const guests = file.byPref ? [] : [...NOW].filter(([code, n]) => !code.endsWith("000") && file.prefs.includes(n.ncode.slice(0, 2)) && !file.prefs.includes(code.slice(0, 2))).map(([code]) => code);
  const key = file.byPref ? `(${isPiece}) ? code.slice(0,2) : 'x'` : `(${isPiece}) ? code : 'x' + (${JSON.stringify(guests)}.indexOf(code) >= 0 ? code : code.slice(0,2))`;
  const tmp = join(TMP, `${file.id}.json`);
  async function shapes(whole) {
    const far = whole && around(whole,1.5);
    await run(MAPSHAPER, [
      "8gb", "-i", basePath,
      "-filter", file.byPref || (framed && !whole) ? isPiece : `(${isPiece}) || ${far ? intersects(far) : near}`,
      "-simplify", ...(whole ? ["variable", `interval=(${isPiece}) || ${near} ? ${fine} : ${longSide(whole)/2500}`] : [`interval=${fine}`]),
      "visvalingam", "planar", "keep-shapes",
      "-each", `key = ${key}`, "-dissolve", "key", "copy-fields=code,pref,gun,city,area",
      "-filter-islands", `min-area=${(size / 600) ** 2}`,
      ...(far ? ["-clip", `bbox=${far.join(",")}`, "-explode",
        "-filter", `key[0] != 'x' || ${near} || this.planarArea >= ${(longSide(whole)/600)**2} || this.innerPct > 0`,
        "-dissolve", "key", "copy-fields=code,pref,gun,city,area"] : []),
      "-o", tmp, "format=geojson", "precision=0.1",
    ], { maxBuffer: 1 << 26 });
    const fs = JSON.parse(readFileSync(tmp, "utf8")).features;
    const pieces = fs.filter(f => f.properties.key[0] !== "x");
    for (const f of pieces) {
      if (!f.properties.key.startsWith("13")) continue;
      if (file.dropSouthOf) keepPolys(f, (_,y) => y > my(file.dropSouthOf.lat));
      else keepPolys(f, withinTokyo);
    }
    return { pieces, context: fs.filter(f => f.properties.key[0] === "x" && f.geometry) };
  }
  // 島を省いた後の全体の長辺で、遠方の陸地の範囲と簡略化の間隔を決める
  let { pieces, context } = await shapes();
  if (framed) ({ pieces, context } = await shapes(union([main,bboxOf(pieces)])));
  else {
    const [w,s,e,n] = around(main,.95*1.6);
    for (const f of context) keepPolys(f, (x,y) => x>w && x<e && y>s && y<n);
  }

  // ホームだけ、沖縄を左上に 1.25 倍で置く
  const boxes = [];
  if (home) {
    const f = pieces.find(f => f.properties.key === "47");
    keepPolys(f, (x,y) => x>mx(122.8) && x<mx(128.6) && y>my(23.9) && y<my(27.95));
    const [w,s,e,n] = bboxOf([f]), inner = size*.018, scale = 1.25;
    mapCoords(f, (x,y) => [main[0]+inner+(x-w)*scale, main[3]-inner+(y-n)*scale]);
    boxes.push([main[0],main[3]-(n-s)*scale-2*inner,main[0]+(e-w)*scale+2*inner,main[3]]);
  }
  const all = framed ? union([main,bboxOf(pieces)]) : file.id === "japan" ? bboxOf(pieces) : union([main,...boxes]);
  const k = 1000 / (framed ? size : longSide(all));
  const toView = (px, py) => [(px - all[0]) * k, (all[3] - py) * k];
  for (const f of [...pieces, ...context]) mapCoords(f, toView);

  const describe = (f, id, name) => {
    // 昔の版は、今と同じ名前のときだけ今のよみがなを使う（コードの使い回しで取り違えないため）。ほかは昔の読みの表、無ければ漢字のまま
    const n = NOW.get(id);
    const yomi = NOW_SRC && !file.byPref ? (n?.ncity === name ? YOMI[n.ncode] : PAST_YOMI[id]) : YOMI[id];
    if (!yomi && !NOW_SRC) throw new Error(`よみがなが無い: ${id} ${name}`);
    if (!yomi) noYomi.set(id, name);
    f.properties = { id, name, yomi: yomi ?? name };
    if (n && !file.byPref) {
      f.properties.to = n.ncode;
      if (n.ncity !== name) f.properties.now = n.ncity;
    }
  };
  for (const f of pieces) {
    if (!polysOf(f.geometry).length) throw new Error(`${file.id}: 形が無くなった ${f.properties.key}`);
    const p = f.properties;
    f.pref = p.pref;
    f.gun = p.gun;
    describe(f, file.byPref ? p.key : p.code, file.byPref ? p.pref : p.city);
    if (!file.codes && file.prefs.join() === "01" && p.area) f.properties.subpref = p.area; // 北海道は数が多いので、トレイで振興局（昔は支庁）ごとに絞り込む
  }
  // 同じ名前の町村があるときだけ、県名（同じ県の中なら郡名）を添える
  for (const f of pieces) {
    const same = pieces.filter((g) => g.properties.name === f.properties.name);
    if (same.length > 1) f.properties.of = same.some((g) => g !== f && g.pref === f.pref) ? f.gun : f.pref;
  }
  pieces.sort((a, b) => a.properties.id.localeCompare(b.properties.id));
  const codes = pieces.map(f => f.properties.id);
  for (const f of context) {
    const { key, pref, city } = f.properties, code = key.slice(1);
    if (!guests.includes(code)) { f.properties = {}; continue; }
    describe(f, code, city);
    f.properties.of = pref;
  }

  const fc = (features) => ({ type: "FeatureCollection", features });
  const topo = topology({ pieces: fc(pieces), context: fc(context) }, framed ? 1e6 : 1e5);
  // 隣どうしが同じ色にならないよう、周りの色数が多い（残りの選択肢が少ない）ものから塗る
  const geoms = topo.objects.pieces.geometries;
  const adj = neighbors(geoms);
  const color = [];
  const usedBy = (i) => new Set(adj[i].map((j) => color[j]).filter((c) => c !== undefined));
  const rest = new Set(geoms.keys());
  while (rest.size) {
    const i = [...rest].reduce((a, b) => (usedBy(b).size - usedBy(a).size || adj[b].length - adj[a].length) > 0 ? b : a);
    const used = usedBy(i);
    color[i] = [0, 1, 2, 3, 4].map((n) => (i + n) % 5).find((n) => !used.has(n)) ?? i % 5;
    geoms[i].properties.c = color[i];
    rest.delete(i);
  }
  const extra = topo.objects.context.geometries.filter((g) => g.properties?.id), joined = [...geoms, ...extra], near2 = extra.length ? neighbors(joined) : [];
  extra.forEach((g, i) => {
    const used = near2[geoms.length + i].map((j) => joined[j].properties.c);
    g.properties.c = [0, 1, 2, 3, 4].find((n) => !used.includes(n)) ?? 0;
  });
  const r1 = (n) => Math.round(n * 10) / 10;
  topo.view = [r1((all[2] - all[0]) * k), r1((all[3] - all[1]) * k)];
  const rect = ([w,s,e,n]) => [...toView(w,n),(e-w)*k,(n-s)*k].map(r1);
  if (framed) topo.frame = rect(main);
  topo.insets = boxes.map(b => ({ box: rect(b) }));
  // 引きで見たときに、まとめて出す名前
  topo.groups = file.byPref
    ? AREAS.map(([name, yomi, ids]) => ({ name, yomi, ids }))
    : file.prefs.length > 1
      ? file.prefs.map((c) => ({
          name: pieces.find((f) => f.properties.id.startsWith(c)).pref,
          yomi: YOMI[c],
          ids: pieces.map((f) => f.properties.id).filter((id) => id.startsWith(c)),
        }))
      : [];
  topo.merc = [all[0], all[3], k];
  const json = JSON.stringify(topo);
  writeFileSync(join(OUT, `${file.id}.json`), json);
  return { id: file.id, n: pieces.length, codes, kb: Math.round(Buffer.byteLength(json) / 1024) };
}

mkdirSync(TMP, { recursive: true });
mkdirSync(OUT, { recursive: true });
const noYomi = new Map();
const extPath = join(TMP, "extents.json");
async function extentsOf(basePath) {
  await run(MAPSHAPER, ["8gb", "-i", basePath, "-each", "b = this.bounds", "-o", extPath, "format=json"], { maxBuffer: 1 << 26 });
  return JSON.parse(readFileSync(extPath, "utf8"));
}
async function buildAll(files, basePath, extents) {
  const queue = [...files], done = [];
  await Promise.all(
    Array.from({ length: Math.min(6, availableParallelism()) }, async () => {
      for (let f; (f = queue.shift()); ) done.push(await build(f, basePath, extents));
    }),
  );
  return done.sort((a, b) => a.id.localeCompare(b.id));
}
const report = (done) => { for (const d of done) console.log(`${d.id}\t${d.n} ピース\t${d.kb} KB`); };

// 政令市ごとの区の地図。カタログには ward-<市のコード> で足す
async function buildWards() {
  const basePath = await base(srcs, year, true), extents = await extentsOf(basePath);
  const files = Object.entries(CITIES).map(([name, code]) => ({ id: `ward-${code}`, prefs: [code.slice(0, 2)], codes: extents.filter((e) => e.owner === name).map((e) => e.code).sort() }));
  const missing = files.filter((f) => f.codes.length < 2);
  if (missing.length) throw new Error(`区が見つからない: ${missing.map((f) => f.id).join("、")}`);
  const done = await buildAll(files, basePath, extents);
  report(done);
  return Object.fromEntries(done.map((d) => [d.id, d.n]));
}
const catalogPath = join(OUT, "catalog.json");
if (ONLY_WARDS) {
  const others = Object.entries(JSON.parse(readFileSync(catalogPath, "utf8"))).filter(([id]) => !id.startsWith("ward-"));
  writeFileSync(catalogPath, JSON.stringify({ ...Object.fromEntries(others), ...(await buildWards()) }));
  rmSync(TMP, { recursive: true });
  process.exit();
}

const basePath = await base(srcs, year);
if (args.includes("--base")) process.exit(); // 「時代を追う」だけに使う年は、ここまででよい
if (NOW_SRC) await joinNow(basePath);
const extents = await extentsOf(basePath);

// 全国の簡略化の基準にも、省く東京都の無人島を含めない
await run(MAPSHAPER, ["8gb", "-i", basePath, "-filter", "code.slice(0,2) == '13'", "-explode", "-each", "b = this.bounds", "-o", extPath, "format=json"]);
const tokyo = JSON.parse(readFileSync(extPath, "utf8")).filter(({b:[w,s,e,n]}) => withinTokyo((w+e)/2,(s+n)/2));
for (const e of extents.filter(e => e.code.startsWith("13"))) e.tokyo = union(tokyo.filter(t => t.code === e.code).map(t => t.b));

// 昔の年の地方は 1 枚が数百〜二千ピースになるので作らない
const done = await buildAll(FILES.filter((f) => !(NOW_SRC && f.id.startsWith("region-"))), basePath, extents);

// 確かめ：全市区町村が県・地方のどちらにもちょうど 1 回ずつ出る
const want = extents.map((e) => e.code).filter((c) => !c.endsWith("000")).sort().join();
for (const kind of NOW_SRC ? ["pref-"] : ["pref-", "region-"]) {
  const got = done.filter((d) => d.id.startsWith(kind)).flatMap((d) => d.codes).sort().join();
  if (got !== want) throw new Error(`${kind}: ピースの過不足がある`);
}
const catalog = Object.fromEntries(done.filter(d => d.id !== "home" && d.n <= MAX_PIECES).map(d => [d.id, d.n]));
const cities = {};
if (NOW_SRC) {
  const counts = {}, names = {};
  for (const code of done.filter(d => d.id.startsWith("pref-")).flatMap(d => d.codes)) {
    const n = NOW.get(code);
    if (!n) continue;
    counts[n.ncode] = (counts[n.ncode] ?? 0) + 1;
    names[n.ncode] = n.ncity;
  }
  for (const to of Object.keys(counts).sort()) {
    if (counts[to] < 2) continue;
    catalog[`city-${to}`] = counts[to];
    cities[to] = names[to];
  }
}
report(done);
if (!NOW_SRC) Object.assign(catalog, await buildWards());
writeFileSync(catalogPath, JSON.stringify(catalog));
if (NOW_SRC) console.log(`今の市区町村に入らなかった（海の上など）: ${extents.filter((e) => !e.code.endsWith("000") && !NOW.has(e.code)).length} 件`);
if (noYomi.size) console.log(`よみがなが無い自治体 ${noYomi.size} 件（画面では漢字のまま）:\n` + [...noYomi].map(([id, name]) => `${id} ${name}`).join("\n"));
if (NOW_SRC || opt("date") || opt("note")) writeFileSync(join(OUT, "era.json"), JSON.stringify({ date: opt("date"), note: opt("note"), cities: NOW_SRC ? cities : undefined }));
rmSync(TMP, { recursive: true });
