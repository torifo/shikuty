#!/usr/bin/env node
// 使い方: node scripts/build_ranking.mjs → apps/web/src/maps/ranking.json（{ 県コード: [1920年の数, 今の数] }。build_time_maps.mjs のあとに）
// 1920年のピースを x で年ごとにたどり、最後の年に入った県で数える（県境をまたいだものは今の県）
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MAPS = join(dirname(fileURLToPath(import.meta.url)), "../../apps/web/src/maps");
const years = readdirSync(join(MAPS, "time")).filter((f) => /^\d{4}\.json$/.test(f)).sort()
  .map((f) => JSON.parse(readFileSync(join(MAPS, "time", f), "utf8")).objects.pieces.geometries);
const last = years.at(-1), counts = {};
for (const g of last) (counts[g.properties.p] ??= [0, 0])[1]++;
let lost = 0;
for (const start of years[0].keys()) {
  let i = start;
  for (const year of years.slice(0, -1)) if (i !== undefined) i = year[i].properties.x;
  if (i === undefined) lost++; // 次の年の地図に重なる所が無い（1920年の小笠原島庁）
  else counts[last[i].properties.p][0]++;
}
const total = Object.values(counts).reduce((n, [then]) => n + then, 0);
if (Object.keys(counts).length !== 47 || total + lost !== years[0].length) throw new Error("数が合わない");
writeFileSync(join(MAPS, "ranking.json"), JSON.stringify(Object.fromEntries(Object.entries(counts).sort())));
console.log(`47 都道府県。1920年 ${total}（たどれない ${lost}）→ 今 ${last.length}`);
