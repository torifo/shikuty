#!/usr/bin/env node
// 使い方: node scripts/build_time_maps.mjs → apps/web/src/maps/time/<年>.json
//   「時代を追う」の画面用。全国を市区町村の細かさで 1 年 1 枚にする。座標は Web メルカトルのまま。
//   元は data/interim/base-<年>.msx（build_web_maps.mjs <N03 ...> <年> --base で作る。昔の版は --encoding=shiftjis）。
// 各ピースの x は、次の年の地図でいちばん広く重なる市区町村の番号。x が同じ隣どうしの境目は、次の年までに消えた境目になる。
// d は、その市区町村が無くなった月（小数の年）。1920年の版にだけ入っているので、同じ場所の同じ名前に引き継ぐ。
//   1920年より後にできた市町村の分は data/ref/dissolved.json（Wikidata、CC0。[名前, 経度, 緯度, 無くなった日]）で埋める。
//   別海村と壬生川町は、まわりを合わせて広くなり、いちばん広く重なるのが 1920年の別の村になるので、1920年の版の日付をここに入れてある。
// s は、その市区町村ができた月（data/ref/founded.json、Wikidata）。前の地図より後にできたものだけに付ける。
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
// 地図の時点（小数の年）。2005年・2006年の版は、無くなった日の分かる市町村の残り方から、中身が 2006年1月1日と 4月1日のものと分かった
const AT = { 1920: 1920, 1950: 1950.75, 1955: 1955.75, 1960: 1960.75, 2000: 2000.75, 2005: 2006, 2006: 2006.25, 2026: 2026 };
// 地図の時点の日付。この日までに無くなったものは、その地図にもう無い
const START = { 1920: "1920-01-01", 1950: "1950-10-01", 1955: "1955-10-01", 1960: "1960-10-01", 2000: "2000-10-01", 2005: "2006-01-01", 2006: "2006-04-01", 2026: "2026-01-01" };
// その年の版に無い島を、近い年の形で埋める（1950年は奄美、1955・1960年は沖縄、2000年代は北方領土が無い）
const FILL = { 1950: 1955, 1955: 1950, 1960: 1950, 2000: 2026, 2005: 2026, 2006: 2026 };
const YEARS = Object.keys(AT);
mkdirSync(TMP, { recursive: true });
mkdirSync(OUT, { recursive: true });
const mapshaper = (...args) => run(MAPSHAPER, ["4gb", ...args], { maxBuffer: 1 << 26 });
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
// a の各ピースに、b のうちいちばん広く重なるもの（b の属性）を付けた表
async function overlap(a, b, fields) {
  const out = join(TMP, "join.json"), name = (f) => `b_${f}`;
  await mapshaper("-i", a, b, "combine-files", "-rename-layers", "a,b",
    "-rename-fields", fields.map((f) => `${name(f)}=${f}`).join(","), "target=b", "-filter-fields", fields.map(name).join(","), "target=b",
    "-join", "b", "largest-overlap", `fields=${fields.map(name).join(",")}`, "target=a", "-drop", "geometry", "target=a", "-o", out, "target=a", "format=json");
  return read(out);
}

const raw = (y) => join(TMP, `${y}-raw.geojson`), geo = (y) => join(TMP, `${y}.geojson`);
for (const y of YEARS) {
  const base = join(ROOT, `data/interim/base-${y}.msx`);
  if (!existsSync(base)) throw new Error(`${base} が無い`);
  // 全国を画面の幅に入れて 16 倍まで拡大しても角が見えない間隔。1 平方 km に満たない島は省く
  // 名前の無いもの（1920年の版の池田湖）は市町村ではない
  await mapshaper("-i", base, "-filter", "!!city && code.slice(2) != '000'", "-simplify", "interval=300", "visvalingam", "planar", "keep-shapes",
    "-filter-islands", "min-area=1000000", "-filter", "this.area > 0", "-each", "end = this.properties.end || null", "-filter-fields", "code,city,end", "-o", raw(y), "format=geojson", "precision=1");
}
for (const y of YEARS) {
  const extra = join(TMP, "extra.geojson"), inputs = [raw(y)];
  if (FILL[y]) {
    const lost = (await overlap(raw(FILL[y]), raw(y), ["code"])).filter((r) => !r.b_code && /^(01|46|47)/.test(r.code)).map((r) => r.code);
    await mapshaper("-i", raw(FILL[y]), "-filter", `${JSON.stringify(lost)}.indexOf(code) >= 0`, "-o", extra, "format=geojson", "precision=1");
    inputs.push(extra);
    console.log(`${y}: ${FILL[y]}年の形で埋めた ${lost.length} 市町村`);
  }
  await mapshaper("-i", ...inputs, ...(inputs.length > 1 ? ["combine-files", "-merge-layers", "force"] : []),
    "-sort", "code", "-each", "i = this.id", "-o", geo(y), "format=geojson", "precision=1");
}

const mx = (lon) => (lon * Math.PI * 6378137) / 180, my = (lat) => 6378137 * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
function table(file) {
  const rows = new Map();
  for (const [name, lon, lat, day] of read(join(ROOT, "data/ref", file))) rows.set(name, [...(rows.get(name) ?? []), [mx(lon), my(lat), day]]);
  return rows;
}
const DISSOLVED = table("dissolved.json"), FOUNDED = table("founded.json");
// 名前が同じで、場所もそのピースの枠の中にあるものの日付。from より後、to 以前のものだけ
function dayIn(rows, { properties: p, geometry }, from, to) {
  if (!rows.has(p.city)) return;
  const points = geometry.coordinates.flat(geometry.type === "Polygon" ? 1 : 2), xs = points.map((q) => q[0]), ys = points.map((q) => q[1]);
  const [w, e, s, n] = [xs, ys].flatMap((v) => [v.reduce((a, b) => Math.min(a, b)), v.reduce((a, b) => Math.max(a, b))]);
  return rows.get(p.city).filter(([px, py, day]) => px > w && px < e && py > s && py < n && day > from && day <= to).map((r) => r[2]).sort().at(-1);
}
// 地図の時点と同じ物差し（10月1日 = .75）で、合併した月の初めにそろえる
const dayOf = (text) => { const [y, m] = text.split("-").map(Number); return Math.round((y + (m - 1) / 12) * 1000) / 1000; };
for (const [n, y] of YEARS.entries()) {
  const next = YEARS[n + 1], joined = new Map(), ends = new Map();
  if (next) {
    for (const r of await overlap(geo(y), geo(next), ["i"])) joined.set(r.i, r.b_i);
    for (const r of n ? await overlap(geo(y), geo(1920), ["city", "end"]) : read(geo(1920)).features.map(({ properties: p }) => ({ i: p.i, city: p.city, b_city: p.city, b_end: p.end }))) {
      const at = r.b_end && r.b_city === r.city && dayOf(r.b_end);
      if (at >= AT[y] && at <= AT[next] && r.b_end > START[y]) ends.set(r.i, at);
    }
    for (const f of read(geo(y)).features) {
      const end = !ends.has(f.properties.i) && dayIn(DISSOLVED, f, START[y], START[next]);
      if (end) ends.set(f.properties.i, dayOf(end));
    }
  }
  const starts = new Map();
  if (n) for (const f of read(geo(y)).features) {
    const day = dayIn(FOUNDED, f, START[YEARS[n - 1]], START[y]);
    if (day) starts.set(f.properties.i, dayOf(day));
  }
  const path = join(TMP, `${y}.json`);
  await mapshaper("-i", geo(y), "-rename-layers", "pieces", "-o", path, "format=topojson", "quantization=60000");
  const topo = read(path), geoms = topo.objects.pieces.geometries;
  topo.at = AT[y];
  geoms.forEach((g, i) => {
    const { i: id, city, code } = g.properties;
    if (id !== i) throw new Error(`${y}: 順番がずれた`);
    g.properties = { n: city.replace(/他$/, "ほか"), ...(joined.get(i) == null ? {} : { x: joined.get(i) }), ...(ends.has(i) ? { d: ends.get(i) } : {}), ...(starts.has(i) ? { s: starts.get(i) } : {}), ...(next ? {} : { p: code.slice(0, 2) }) };
  });
  if (!next) {
    // 面の色は最後の年の市区町村で決める。隣どうしは違う色にする
    const adj = neighbors(geoms), color = [];
    for (const i of [...geoms.keys()].sort((a, b) => adj[b].length - adj[a].length)) {
      const used = new Set(adj[i].map((j) => color[j]));
      color[i] = [0, 1, 2, 3, 4].map((c) => (i + c) % 5).find((c) => !used.has(c)) ?? i % 5;
      geoms[i].properties.c = color[i];
    }
    // はじめに見せる範囲は、パズルの地図の枠と同じにする。全国は沖縄と小笠原を除く
    topo.frames = { japan: [mx(128.4), my(30.1), mx(148.95), my(45.7)].map(Math.round) };
    for (const file of readdirSync(join(OUT, "..", y)).filter((f) => /^(pref|region)-/.test(f)).sort()) {
      const { merc: [x0, y0, k], view, frame = [0, 0, ...view] } = read(join(OUT, "..", y, file));
      const [l, t, w, h] = frame;
      topo.frames[file.slice(0, -5)] = [x0 + l / k, y0 - (t + h) / k, x0 + (l + w) / k, y0 - t / k].map(Math.round);
    }
  }
  delete topo.bbox;
  const json = JSON.stringify(topo);
  writeFileSync(join(OUT, `${y}.json`), json);
  // 合併したまとまりのうち、日付の分かるものの割合
  const groups = new Map();
  geoms.forEach(({ properties: p }) => { if (p.x !== undefined) groups.set(p.x, [...(groups.get(p.x) ?? []), p.d]); });
  const merged = [...groups.values()].filter((g) => g.length > 1);
  console.log(`できた月の分かるもの ${starts.size}`);
  console.log(`${y}\t${geoms.length} 市区町村\tつながらない ${next ? geoms.filter((g) => g.properties.x === undefined).length : "-"}\t合併 ${merged.length}（日付あり ${merged.filter((g) => g.some(Boolean)).length}）\t${Math.round(json.length / 1024)} KB`);
}
rmSync(TMP, { recursive: true });
