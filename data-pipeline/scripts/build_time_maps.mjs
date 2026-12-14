#!/usr/bin/env node
// 使い方: node scripts/build_time_maps.mjs 1950 2000 2026 → apps/web/src/maps/time/<年>.json
//   「時代を追う」の画面用。全国を市区町村の細かさで 1 年 1 枚にする。座標は Web メルカトルのまま。
//   元は data/interim/base-<年>.msx（無い年は build_web_maps.mjs <N03 ...> <年> --base で作る）。
// 各ピースの x は、次の年の地図でいちばん広く重なる市区町村の番号。x が同じ隣どうしの境目は、次の年までに消えた境目になる。
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { neighbors } from "topojson-client";

const run = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MAPSHAPER = join(ROOT, "node_modules/.bin/mapshaper-xl");
const TMP = join(ROOT, "data/interim/time"), OUT = join(ROOT, "../apps/web/src/maps/time");
const YEARS = process.argv.slice(2).sort();
// 地図の時点（小数の年）
const AT = { 1950: 1950.75, 2000: 2000.75, 2026: 2026 };
if (YEARS.length < 2 || !YEARS.every((y) => AT[y])) throw new Error("使い方: build_time_maps.mjs <年> <年> ...");
mkdirSync(TMP, { recursive: true });
mkdirSync(OUT, { recursive: true });
const mapshaper = (...args) => run(MAPSHAPER, ["4gb", ...args], { maxBuffer: 1 << 26 });

const geo = (y) => join(TMP, `${y}.geojson`);
for (const y of YEARS) {
  const base = join(ROOT, `data/interim/base-${y}.msx`);
  if (!existsSync(base)) throw new Error(`${base} が無い`);
  // 全国を画面の幅に入れて 16 倍まで拡大しても角が見えない間隔。1 平方 km に満たない島は省く
  await mapshaper("-i", base, "-filter", "code.slice(2) != '000'", "-simplify", "interval=300", "visvalingam", "planar", "keep-shapes",
    "-filter-islands", "min-area=1000000", "-filter", "this.area > 0", "-sort", "code", "-each", "i = this.id", "-filter-fields", "i,code,city", "-o", geo(y), "format=geojson", "precision=1");
}
for (const [n, y] of YEARS.entries()) {
  const next = YEARS[n + 1], joined = new Map();
  if (next) {
    const out = join(TMP, "join.json");
    await mapshaper("-i", geo(y), geo(next), "combine-files", "-rename-layers", "a,b", "-rename-fields", "x=i", "target=b", "-filter-fields", "x", "target=b",
      "-join", "b", "largest-overlap", "fields=x", "target=a", "-drop", "geometry", "target=a", "-o", out, "target=a", "format=json");
    for (const r of JSON.parse(readFileSync(out, "utf8"))) joined.set(r.i, r.x);
  }
  const path = join(TMP, `${y}.json`);
  await mapshaper("-i", geo(y), "-rename-layers", "pieces", "-o", path, "format=topojson", "quantization=60000");
  const topo = JSON.parse(readFileSync(path, "utf8")), geoms = topo.objects.pieces.geometries;
  topo.at = AT[y];
  geoms.forEach((g, i) => {
    if (g.properties.i !== i) throw new Error(`${y}: 順番がずれた`);
    g.properties = { n: g.properties.city, ...(joined.get(i) == null ? {} : { x: joined.get(i) }), ...(next ? {} : { p: g.properties.code.slice(0, 2) }) };
  });
  if (!next) {
    // 面の色は最後の年の市区町村で決める。隣どうしは違う色にする
    const adj = neighbors(geoms), color = [];
    for (const i of [...geoms.keys()].sort((a, b) => adj[b].length - adj[a].length)) {
      const used = new Set(adj[i].map((j) => color[j]));
      color[i] = [0, 1, 2, 3, 4].map((c) => (i + c) % 5).find((c) => !used.has(c)) ?? i % 5;
      geoms[i].properties.c = color[i];
    }
    // はじめに見せる範囲は、パズルの地図の枠と同じにする。全国は本土だけ
    const mx = (lon) => Math.round((lon * Math.PI * 6378137) / 180), my = (lat) => Math.round(6378137 * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)));
    topo.frames = { japan: [mx(128.4), my(30.1), mx(146), my(45.7)] };
    for (const file of readdirSync(join(OUT, "..", y)).filter((f) => /^(pref|region)-/.test(f)).sort()) {
      const { merc: [x0, y0, k], view, frame = [0, 0, ...view] } = JSON.parse(readFileSync(join(OUT, "..", y, file), "utf8"));
      const [l, t, w, h] = frame;
      topo.frames[file.slice(0, -5)] = [x0 + l / k, y0 - (t + h) / k, x0 + (l + w) / k, y0 - t / k].map(Math.round);
    }
  }
  delete topo.bbox;
  const json = JSON.stringify(topo);
  writeFileSync(join(OUT, `${y}.json`), json);
  console.log(`${y}\t${geoms.length} 市区町村\t次の年に重なりが無い ${next ? geoms.filter((g) => g.properties.x === undefined).length : "-"}\t${Math.round(json.length / 1024)} KB`);
}
rmSync(TMP, { recursive: true });
