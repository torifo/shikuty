#!/usr/bin/env node
// 使い方: node scripts/build_areas.mjs <area.json> → apps/web/src/maps/areas.json（build_web_maps.mjs のあとに）
// area.json は https://www.jma.go.jp/bosai/common/const/area.json 。天気予報の区分（class10s）と、市町村等をまとめた地域（class15s）を使う
// 形は { 県コード: [[天気予報の地域, [[細かい地域, [市区町村コードの下 3 桁]]]]] }。並びは気象庁の番号の順
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MAPS = join(dirname(fileURLToPath(import.meta.url)), "../../apps/web/src/maps");
const { class10s, class15s, class20s } = JSON.parse(readFileSync(process.argv[2], "utf8"));
// 気象庁が 2 つ以上に分けている市町村は、役所のある方に入れる
const OFFICE = { "01206": "釧路南西部", "01208": "北見地方", "01346": "渡島北部", "04100": "東部仙台", "04213": "登米・東部栗原", "04215": "東部大崎", "04421": "東部仙台",
  "07203": "中通り中部", "07344": "中通り中部", "20202": "松本地域", "20215": "松本地域", "22100": "中部南", "22130": "遠州南", "23211": "西三河北西部", "25201": "近江南部",
  "29207": "五條・北部吉野", "31201": "鳥取地区", "36207": "美馬北部・阿北", "36468": "美馬北部・阿北", "42202": "佐世保・東彼地区", "42209": "下対馬", "42212": "西彼杵半島", "46215": "川薩・姶良" };
const plain = (name) => name.normalize("NFKC"); // ２３区 → 23区
// 県の全体から見ると、どこの北か分からない名前
const CLEAR = { "奄美地方/北部": "奄美北部", "奄美地方/南部": "奄美南部", "本島中南部/中部": "本島中部", "本島中南部/南部": "本島南部" };
const parents = {};
for (const [code, { parent }] of Object.entries(class20s)) (parents[code.slice(0, 5)] ??= new Set()).add(parent);
// 神戸市・広島市は区ごとにしか載っていない
for (const [city, wards] of [["28100", /^281[01]/], ["34100", /^3410/]]) parents[city] = new Set(Object.keys(class20s).filter((c) => wards.test(c)).map((c) => class20s[c].parent));

const out = {}, used = new Set();
for (const file of readdirSync(join(MAPS, "2026")).filter((f) => /^pref-\d\d\.json$/.test(f)).sort()) {
  const pref = file.slice(5, 7), cells = new Map(), north = [];
  for (const { properties: { id, name } } of JSON.parse(readFileSync(join(MAPS, "2026", file), "utf8")).objects.pieces.geometries) {
    if (/^01(69[5-9]|700)$/.test(id)) { north.push(id.slice(2)); continue; } // 北方領土の 6 村は気象庁の区分に無い
    const found = [...(parents[id] ?? [])];
    const cell = found.length === 1 ? found[0] : found.find((c) => class15s[c].name === OFFICE[id]);
    if (!cell) throw new Error(`区分が決まらない: ${id} ${name} ${found.map((c) => class15s[c].name)}`);
    if (found.length > 1) used.add(id);
    if (!cells.has(cell)) cells.set(cell, []);
    cells.get(cell).push(id.slice(2));
  }
  const areas = new Map();
  for (const [cell, codes] of [...cells].sort(([a], [b]) => a.localeCompare(b))) {
    const { name, parent } = class15s[cell];
    if (!areas.has(parent)) areas.set(parent, []);
    areas.get(parent).push([CLEAR[class10s[parent].name + "/" + name] ?? plain(name), codes.sort()]);
  }
  out[pref] = [...areas].sort(([a], [b]) => a.localeCompare(b)).map(([parent, list]) => [plain(class10s[parent].name), list]);
  if (north.length) out[pref].push(["北方領土", [["北方領土", north.sort()]]]);
  const names = out[pref].flatMap(([, list]) => list.map(([name]) => name));
  if (new Set(names).size !== names.length) throw new Error(`同じ名前の地域がある: ${pref}`);
}
if (used.size !== Object.keys(OFFICE).length) throw new Error("OFFICE に使わない行がある: " + Object.keys(OFFICE).filter((id) => !used.has(id)));
writeFileSync(join(MAPS, "areas.json"), JSON.stringify(out));
const all = Object.values(out).flat();
console.log(`${Object.keys(out).length} 都道府県、天気予報の地域 ${all.length}、細かい地域 ${all.flatMap(([, list]) => list).length}、市区町村 ${all.flatMap(([, list]) => list.flatMap(([, codes]) => codes)).length}`);
