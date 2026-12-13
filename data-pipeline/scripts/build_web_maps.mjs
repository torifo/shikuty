#!/usr/bin/env node
// 使い方: node scripts/build_web_maps.mjs <N03.geojson|.shp ...> <年> [--now=<今の N03.geojson>] [--date=2000年10月1日] [--note=見本]
//   → apps/web/src/maps/<年>/*.json。県ごとのファイルしか無い年は 47 本を並べて渡す（shp の文字コードは --encoding=shiftjis）。
//   --now を付けると、昔の自治体が今のどの市区町村に入るかを各ピースの now に入れる。--date・--note は era.json（画面の注記）になる。
// 座標は Web メルカトルを長辺 1000 の画面座標（y は下向き）に直したもの。merc で元の座標に戻せる。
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
const NOW_SRC = opt("now");
const encoding = opt("encoding");
const OUT = join(ROOT, "../apps/web/src/maps", year);
const YOMI = JSON.parse(readFileSync(join(ROOT, "data/ref/municipality_yomi.json"), "utf8"));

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

// 政令市は区に割らず 1 市 1 ピースにする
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

// 本土から遠い島。別枠に入れて 1 画面に収める。clip は [西, 南, 東, 北]（度）で、外にはみ出す無人島を省く。
const ISLANDS = {
  oshima: { label: "大島・神津島", codes: ["13361", "13362", "13363", "13364"] },
  miyake: { label: "三宅島", codes: ["13381", "13382"], clip: [139.3, 33.7, 139.8, 34.2] },
  hachijo: { label: "八丈島", codes: ["13401"], clip: [139.6, 32.9, 140.0, 33.3] },
  aogashima: { label: "青ヶ島", codes: ["13402"], clip: [139.6, 32.3, 139.9, 32.6] },
  ogasawara: { label: "小笠原", codes: ["13421"], clip: [141.9, 26.4, 142.5, 27.9] },
  tokara: { label: "トカラ", codes: ["46304"] },
  amami: {
    label: "奄美",
    codes: ["46222", "46523", "46524", "46525", "46527", "46529", "46530", "46531", "46532", "46533", "46534", "46535"],
  },
  miyako: { label: "宮古", codes: ["47214", "47375"] },
  yaeyama: { label: "八重山", codes: ["47207", "47381", "47382"], clip: [122.8, 23.9, 124.6, 24.9] },
  daito: { label: "大東", codes: ["47357", "47358"], clip: [131.0, 25.6, 131.5, 26.1] },
};
const TOKYO = (k) => [
  ["oshima", 0.7 * k],
  ["miyake", 0.7 * k],
  ["hachijo", k],
  ["aogashima", k],
  ["ogasawara", 0.3 * k],
];
const ALL_OKINAWA = { label: "沖縄県", prefix: "47", clip: [122.8, 23.9, 128.6, 27.95], place: "topleft" };
const OKINAWA_MAIN = { label: "沖縄本島", prefix: "47" };

const FILES = [
  { id: "japan", prefs: REGIONS.flat(), byPref: true, insets: [[ALL_OKINAWA, 1.25]], dropSouthOf: { prefix: "13", lat: 31 } },
  ...REGIONS.map((prefs, i) => ({
    id: `region-${i + 1}`,
    prefs,
    side: i === 2 ? "right" : "left",
    insets:
      i === 2
        ? TOKYO(2)
        : i === 7
          ? [["tokara", 0.6], ["amami", 0.9], ["daito", 1.5], ["miyako", 1.3], ["yaeyama", 1.1], [OKINAWA_MAIN, 1.3]]
          : [],
  })),
  ...REGIONS.flat().map((p) => ({
    id: `pref-${p}`,
    prefs: [p],
    side: p === "13" ? "right" : "left",
    insets:
      p === "13" ? TOKYO(1) : p === "46" ? [["tokara", 0.6], ["amami", 0.9]] : p === "47" ? [["miyako", 1], ["yaeyama", 1], ["daito", 1]] : [],
  })),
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

// 箱を行（下）か列（横）に詰め、外接枠の長辺がいちばん短い並べ方を返す
function bestLayout(main, boxes, gap, side) {
  if (!boxes.length) return new Map();
  const [mw, mh] = [main[2] - main[0], main[3] - main[1]];
  let best;
  for (const below of [true, false]) {
    for (let limit = below ? mw : mh; limit <= (below ? mw : mh) * 2.5; limit *= 1.1) {
      const at = new Map();
      let along = 0, depth = gap, thick = 0, long = 0;
      for (const s of boxes) {
        const [len, dep] = below ? [s.w, s.h] : [s.h, s.w];
        if (along > 0 && along + len > limit) [along, depth, thick] = [0, depth + thick + gap, 0];
        at.set(s, below ? [main[0] + along, main[1] - depth] : [side === "left" ? main[0] - depth - s.w : main[2] + depth, main[1] + mh - along]);
        along += len + gap;
        long = Math.max(long, along - gap);
        thick = Math.max(thick, dep);
      }
      const w = below ? Math.max(mw, long) : mw + depth + thick;
      const h = below ? mh + depth + thick : Math.max(mh, long);
      if (!best || Math.max(w, h) < best.size) best = { size: Math.max(w, h), at };
    }
  }
  return best.at;
}

// 2024 年版から政令市の区は N03_005、市名は N03_004。それ以前は N03_003 が政令市名で N03_004 が区名
const WARD_OF_OLD = `(!$.properties.N03_005 && (${JSON.stringify(CITIES)})[N03_003] && /区$/.test(N03_004))`;
async function base(files, name) {
  const path = join(ROOT, `data/interim/base-${name}.msx`);
  if (existsSync(path)) return path;
  await run(MAPSHAPER, [
    "12gb", "-i", ...files, ...(files.length > 1 ? ["combine-files"] : []), ...(encoding ? [`encoding=${encoding}`] : []),
    ...(files.length > 1 ? ["-merge-layers"] : []),
    "-each", `code = $.properties.N03_005 ? (${JSON.stringify(CITIES)})[N03_004] : ${WARD_OF_OLD} ? (${JSON.stringify(CITIES)})[N03_003] : N03_007, pref = N03_001, gun = ${WARD_OF_OLD} ? null : N03_003, city = ${WARD_OF_OLD} ? N03_003 : N03_004`,
    "-dissolve", "code", "copy-fields=pref,gun,city",
    "-proj", "webmercator", "-simplify", "interval=20", "visvalingam", "planar", "keep-shapes", "-clean", "rewind", "-o", path,
  ]);
  return path;
}

// 昔のピースの代表点が、今の版のどの市区町村に入るか（code → { ncode, ncity }）。--now が無いときは空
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
    "-points", "inner", "target=old", "-join", "now", "fields=ncode,ncity", "target=old",
    "-o", out, "target=old", "format=json",
  ], { maxBuffer: 1 << 26 });
  for (const r of JSON.parse(readFileSync(out, "utf8"))) if (r.ncode) NOW.set(r.code, r);
}
const nowCode = (code) => NOW.get(code)?.ncode ?? code;

const inCodes = (codes) => `${JSON.stringify(codes)}.indexOf(code) >= 0`;

async function build(file, basePath, extents) {
  const insets = file.insets.map(([k, scale]) => ({ ...(typeof k === "string" ? ISLANDS[k] : k), scale }));
  const namedCodes = new Set(insets.flatMap((s) => s.codes ?? []));
  const insetOf = (code) =>
    insets.find((s) => s.codes?.includes(code)) ?? (namedCodes.has(code) ? undefined : insets.find((s) => s.prefix && code.startsWith(s.prefix)));

  // 主な範囲（別枠を除いたピースの外接枠）を、土台データの外接枠から先に求める
  const main = [Infinity, Infinity, -Infinity, -Infinity];
  for (const e of extents) {
    if (!file.prefs.includes(e.code.slice(0, 2)) || e.code.endsWith("000") || insetOf(nowCode(e.code))) continue;
    if (file.dropSouthOf && e.code.startsWith(file.dropSouthOf.prefix) && e.b[1] < my(file.dropSouthOf.lat)) continue;
    main[0] = Math.min(main[0], e.b[0]); main[1] = Math.min(main[1], e.b[1]);
    main[2] = Math.max(main[2], e.b[2]); main[3] = Math.max(main[3], e.b[3]);
  }
  const size = Math.max(main[2] - main[0], main[3] - main[1]);
  const cx = (main[0] + main[2]) / 2, cy = (main[1] + main[3]) / 2, pad = size * 0.95;
  const isPiece = `${JSON.stringify(file.prefs)}.indexOf(code.slice(0,2)) >= 0 && code.slice(2) != '000'`;
  const near = `(this.bounds[2] > ${cx - pad} && this.bounds[0] < ${cx + pad} && this.bounds[3] > ${cy - pad} && this.bounds[1] < ${cy + pad})`;
  const key = file.byPref ? `(${isPiece}) ? code.slice(0,2) : 'x'` : `(${isPiece}) ? code : 'x' + code.slice(0,2)`;
  const tmp = join(TMP, `${file.id}.json`);
  await run(MAPSHAPER, [
    "8gb", "-i", basePath,
    "-filter", file.byPref ? isPiece : `(${isPiece}) || ${near}`,
    "-simplify", `interval=${Math.max(20, size / 2500)}`, "visvalingam", "planar", "keep-shapes",
    "-each", `key = ${key}`, "-dissolve", "key", "copy-fields=code,pref,gun,city",
    "-filter-islands", `min-area=${(size / 600) ** 2}`,
    "-o", tmp, "format=geojson", "precision=0.1",
  ], { maxBuffer: 1 << 26 });

  const fs = JSON.parse(readFileSync(tmp, "utf8")).features;
  const pieces = fs.filter((f) => f.properties.key[0] !== "x");
  const context = fs.filter((f) => f.properties.key[0] === "x" && f.geometry);
  for (const f of context) {
    // 画面の外まで続く陸地は、地図の周りだけ残す
    keepPolys(f, (x, y) => Math.abs(x - cx) < pad * 1.6 && Math.abs(y - cy) < pad * 1.6);
  }
  if (file.dropSouthOf)
    for (const f of pieces)
      if (f.properties.key.startsWith(file.dropSouthOf.prefix)) keepPolys(f, (_, y) => y > my(file.dropSouthOf.lat));

  // 別枠：japan は左上の海、ほかは下か横のうち、全体がいちばん大きく見える並べ方を選ぶ
  const gap = size * 0.02, inner = size * 0.018, labelH = size * 0.035;
  const boxes = insets.map((s) => {
    const group = pieces.filter((f) => insetOf(file.byPref ? f.properties.key + "999" : nowCode(f.properties.code)) === s);
    if (s.clip) {
      const [w, so, e, n] = [mx(s.clip[0]), my(s.clip[1]), mx(s.clip[2]), my(s.clip[3])];
      for (const f of group) keepPolys(f, (px, py) => px > w && px < e && py > so && py < n);
    }
    const b = bboxOf(group);
    return {
      ...s, group, from: b,
      w: Math.max((b[2] - b[0]) * s.scale, size * 0.026 * s.label.length) + inner * 2,
      h: (b[3] - b[1]) * s.scale + inner * 2 + labelH,
    };
  });
  const place = bestLayout(main, boxes.filter((s) => s.place !== "topleft"), gap, file.side ?? "left");
  for (const s of boxes) {
    const [bx, top] = s.place === "topleft" ? [main[0], main[3]] : place.get(s);
    const ox = bx + (s.w - (s.from[2] - s.from[0]) * s.scale) / 2, oy = top - s.h + inner;
    for (const f of s.group) mapCoords(f, (px, py) => [ox + (px - s.from[0]) * s.scale, oy + (py - s.from[1]) * s.scale]);
    s.b = [bx, top - s.h, bx + s.w, top];
  }

  const all = [...main];
  for (const { b } of boxes) {
    all[0] = Math.min(all[0], b[0]); all[1] = Math.min(all[1], b[1]);
    all[2] = Math.max(all[2], b[2]); all[3] = Math.max(all[3], b[3]);
  }
  const k = 1000 / Math.max(all[2] - all[0], all[3] - all[1]);
  const toView = (px, py) => [(px - all[0]) * k, (all[3] - py) * k];
  for (const f of [...pieces, ...context]) mapCoords(f, toView);

  for (const f of pieces) {
    if (!polysOf(f.geometry).length) throw new Error(`${file.id}: 形が無くなった ${f.properties.key}`);
    const p = f.properties;
    const name = file.byPref ? p.pref : p.city;
    const id = file.byPref ? p.key : p.code;
    // 昔の版は、今と同じ名前のときだけ今のよみがなを使う（コードの使い回しで取り違えないため）。無ければ漢字のまま
    const n = NOW.get(id);
    const yomi = NOW_SRC && !file.byPref ? (n?.ncity === name ? YOMI[n.ncode] : undefined) : YOMI[id];
    if (!yomi && !NOW_SRC) throw new Error(`よみがなが無い: ${id} ${name}`);
    if (!yomi) noYomi.set(id, name);
    f.pref = p.pref;
    f.gun = p.gun;
    f.properties = { id, name, yomi: yomi ?? name };
    if (n && n.ncity !== name && !file.byPref) f.properties.now = n.ncity;
  }
  // 同じ名前の町村があるときだけ、県名（同じ県の中なら郡名）を添える
  for (const f of pieces) {
    const same = pieces.filter((g) => g.properties.name === f.properties.name);
    if (same.length > 1) f.properties.of = same.some((g) => g !== f && g.pref === f.pref) ? f.gun : f.pref;
  }
  pieces.sort((a, b) => a.properties.id.localeCompare(b.properties.id));
  for (const f of context) f.properties = {};

  const fc = (features) => ({ type: "FeatureCollection", features });
  const topo = topology({ pieces: fc(pieces), context: fc(context) }, 1e5);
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
  const r1 = (n) => Math.round(n * 10) / 10;
  topo.view = [r1((all[2] - all[0]) * k), r1((all[3] - all[1]) * k)];
  topo.insets = boxes.map(({ label, b }) => {
    const [x0, y0] = toView(b[0], b[3]), [x1, y1] = toView(b[2], b[1]);
    return { label, box: [x0, y0, x1 - x0, y1 - y0].map(r1) };
  });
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
  writeFileSync(join(OUT, `${file.id}.json`), JSON.stringify(topo));
  return { id: file.id, n: pieces.length, codes: pieces.map((f) => f.properties.id), kb: Math.round(JSON.stringify(topo).length / 1024) };
}

mkdirSync(TMP, { recursive: true });
mkdirSync(OUT, { recursive: true });
const noYomi = new Map();
const basePath = await base(srcs, year);
if (NOW_SRC) await joinNow(basePath);
const extPath = join(TMP, "extents.json");
await run(MAPSHAPER, ["8gb", "-i", basePath, "-each", "b = this.bounds", "-o", extPath, "format=json"], { maxBuffer: 1 << 26 });
const extents = JSON.parse(readFileSync(extPath, "utf8"));

const queue = [...FILES], done = [];
await Promise.all(
  Array.from({ length: Math.min(6, availableParallelism()) }, async () => {
    for (let f; (f = queue.shift()); ) done.push(await build(f, basePath, extents));
  }),
);

// 確かめ：全市区町村が県・地方のどちらにもちょうど 1 回ずつ出る
const want = extents.map((e) => e.code).filter((c) => !c.endsWith("000")).sort().join();
for (const kind of ["pref-", "region-"]) {
  const got = done.filter((d) => d.id.startsWith(kind)).flatMap((d) => d.codes).sort().join();
  if (got !== want) throw new Error(`${kind}: ピースの過不足がある`);
}
done.sort((a, b) => a.id.localeCompare(b.id));
writeFileSync(join(OUT, "catalog.json"), JSON.stringify(Object.fromEntries(done.map((d) => [d.id, d.n]))));
for (const d of done) console.log(`${d.id}\t${d.n} ピース\t${d.kb} KB`);
if (NOW_SRC) console.log(`今の市区町村に入らなかった（海の上など）: ${extents.filter((e) => !e.code.endsWith("000") && !NOW.has(e.code)).length} 件`);
if (noYomi.size) console.log(`よみがなが無い自治体 ${noYomi.size} 件（画面では漢字のまま）:\n` + [...noYomi].map(([id, name]) => `${id} ${name}`).join("\n"));
if (opt("date") || opt("note")) writeFileSync(join(OUT, "era.json"), JSON.stringify({ date: opt("date"), note: opt("note") }));
rmSync(TMP, { recursive: true });
