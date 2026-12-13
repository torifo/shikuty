#!/usr/bin/env node
// 使い方: node scripts/export_insets.mjs <base-YYYY.msx> [年]  → data/ref/inset_sources.json（別枠の元の範囲と倍率。ISLANDS は build_web_maps.mjs と同じ定義）
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { feature } from "topojson-client";

const run = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const [base, year = "2026"] = process.argv.slice(2);
if (!base) throw new Error("使い方: export_insets.mjs <base.msx> [年]");
const MAPS = join(ROOT, "../apps/web/src/maps", year);
const OUT = join(ROOT, "data/ref/inset_sources.json");

const R = 6378137;
const mx = (lon) => (lon * Math.PI * R) / 180;
const my = (lat) => R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const AMAMI = ["46222", "46523", "46524", "46525", "46527", "46529", "46530", "46531", "46532", "46533", "46534", "46535"];
const NAMED_OKINAWA = ["47357", "47358", "47214", "47375", "47207", "47381", "47382"];
// codes は島のコード、prefix は県全体（named を除く）
const ISLANDS = {
  "大島・神津島": { codes: ["13361", "13362", "13363", "13364"] },
  三宅島: { codes: ["13381", "13382"], clip: [139.3, 33.7, 139.8, 34.2] },
  八丈島: { codes: ["13401"], clip: [139.6, 32.9, 140.0, 33.3] },
  青ヶ島: { codes: ["13402"], clip: [139.6, 32.3, 139.9, 32.6] },
  小笠原: { codes: ["13421"], clip: [141.9, 26.4, 142.5, 27.9] },
  トカラ: { codes: ["46304"] },
  奄美: { codes: AMAMI },
  宮古: { codes: ["47214", "47375"] },
  八重山: { codes: ["47207", "47381", "47382"], clip: [122.8, 23.9, 124.6, 24.9] },
  大東: { codes: ["47357", "47358"], clip: [131.0, 25.6, 131.5, 26.1] },
  沖縄県: { prefix: "47", clip: [122.8, 23.9, 128.6, 27.95] },
  沖縄本島: { prefix: "47", except: NAMED_OKINAWA },
};

const SCALES = [0.3, 0.6, 0.7, 0.9, 1, 1.1, 1.25, 1.3, 1.4, 1.5, 2];
const tmp = join(ROOT, "data/interim/insets");
mkdirSync(tmp, { recursive: true });
const wanted = [...new Set(Object.values(ISLANDS).flatMap((s) => s.codes ?? []))];
const file = join(tmp, "islands.json");
await run(join(ROOT, "node_modules/.bin/mapshaper-xl"), [
  "8gb", "-i", base,
  "-filter", `${JSON.stringify(wanted)}.indexOf(code) >= 0 || code.slice(0,2) == '47'`,
  "-o", file, "format=geojson", "precision=0.1",
], { maxBuffer: 1 << 26 });
const fs = JSON.parse(readFileSync(file, "utf8")).features;
rmSync(tmp, { recursive: true });

const polysOf = (g) => (!g ? [] : g.type === "Polygon" ? [g.coordinates] : g.coordinates);
const bbox = (polys) => {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of polys) for (const [x, y] of p[0]) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
  return b;
};
const area = (ring) => Math.abs(ring.reduce((a, [x, y], i) => { const [x2, y2] = ring[(i + 1) % ring.length]; return a + x * y2 - x2 * y; }, 0)) / 2;
const polyArea = (p) => area(p[0]) - p.slice(1).reduce((a, r) => a + area(r), 0);
// build_web_maps.mjs と同じく、小さな島（filter-islands）を落としてから、外周の外接枠の中心が clip の中にある多角形だけ残す
function source(def, minArea) {
  const pick = fs.filter((f) => def.codes ? def.codes.includes(f.properties.code) : f.properties.code.startsWith(def.prefix) && !def.except?.includes(f.properties.code));
  let polys = pick.flatMap((f) => polysOf(f.geometry)).filter((p) => polyArea(p) >= minArea);
  if (def.clip) {
    const [w, s, e, n] = [mx(def.clip[0]), my(def.clip[1]), mx(def.clip[2]), my(def.clip[3])];
    polys = polys.filter((p) => { const b = bbox([p]); const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2; return cx > w && cx < e && cy > s && cy < n; });
  }
  if (!polys.length) throw new Error("島の形が無い");
  return bbox(polys).map((v) => Math.round(v * 10) / 10);
}

const result = {};
for (const id of Object.keys(JSON.parse(readFileSync(join(MAPS, "catalog.json"), "utf8")))) {
  const topo = JSON.parse(readFileSync(join(MAPS, `${id}.json`), "utf8"));
  if (!topo.insets.length) continue;
  const k = topo.merc[2];
  const pieces = feature(topo, topo.objects.pieces).features;
  const inBox = ([bx, by, bw, bh], p) => {
    const b = bbox(polysOf(p.geometry));
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    return cx >= bx && cx <= bx + bw && cy >= by && cy <= by + bh;
  };
  // filter-islands の閾値は主な範囲の長辺で決まるので、別枠の外のピースから長辺を求める
  const mb = bbox(pieces.filter((p) => !topo.insets.some((s) => inBox(s.box, p))).flatMap((p) => polysOf(p.geometry)));
  const minArea = (Math.max(mb[2] - mb[0], mb[3] - mb[1]) / k / 600) ** 2;
  result[id] = topo.insets.map(({ label, box }) => {
    if (!ISLANDS[label]) throw new Error(`${id}: 知らない別枠 ${label}`);
    const f = source(ISLANDS[label], minArea);
    const vb = bbox(pieces.filter((p) => inBox(box, p)).flatMap((p) => polysOf(p.geometry)));
    // 簡略化と小さな島の誤差は、build_web_maps.mjs で使っている倍率のうち最も近いものに吸収する
    const fit = ((vb[2] - vb[0]) / ((f[2] - f[0]) * k) + (vb[3] - vb[1]) / ((f[3] - f[1]) * k)) / 2;
    const scale = SCALES.reduce((a, b) => (Math.abs(b - fit) < Math.abs(a - fit) ? b : a));
    if (Math.abs(fit / scale - 1) > 0.06) throw new Error(`${id} ${label}: 倍率が合わない fit=${fit.toFixed(3)}`);
    return { label, from: f, scale };
  });
}
writeFileSync(OUT, JSON.stringify(result));
console.log(`${Object.keys(result).length} 枚の地図の別枠を書き出した → ${OUT}`);
for (const [id, v] of Object.entries(result)) if (id === "region-3" || id === "japan" || id === "region-8") console.log(id, v.map((s) => `${s.label}×${s.scale}`).join(" "));
