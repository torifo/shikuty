import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { buildPages, framesOf } from "../pref-pages.ts";
import { PREFECTURES } from "./prefectures.ts";
import { levels } from "./rules.ts";

const SITE = "https://shikuty.opus.riumu.net";
const json = (path: string) => JSON.parse(readFileSync(new URL("./maps/" + path, import.meta.url), "utf-8"));
const catalog = (year: string): Record<string, number> => json(`${year}/catalog.json`);
const { pages, sitemap } = buildPages();
const all = (source: string, pattern: RegExp) => [...source.matchAll(pattern)].map(m => m[1]);
const one = (source: string, pattern: RegExp) => { const found = all(source, pattern); assert.equal(found.length, 1, String(pattern)); return found[0]; };
const TITLE = /<title>([^<]*)<\/title>(?!<\/path>)/g; // 地図の中にも市区町村の名前の title がある
// 都道府県のページは、一覧のページに並ぶ順ではなくコードの順（北海道が先頭）で作られる
const prefPages = [...pages].slice(1).map(([path, html], i) => ({ ...PREFECTURES[i], path, html }));

test("都道府県のページ：一覧と 47 都道府県の 48 ページがあり、サイトマップと正規の URL が合う", () => {
  assert.equal(pages.size, 48); assert.ok(pages.has("/pref/")); assert.equal(prefPages.length, 47);
  assert.deepEqual(all(sitemap, /<loc>(.*?)<\/loc>/g), ["/", ...pages.keys()].map(path => SITE + path));
  for (const [path, html] of pages) {
    assert.match(path, /^\/pref\/(?:[a-z]+\/)?$/);
    assert.equal(one(html, /<link rel="canonical" href="(.*?)">/g), SITE + path);
    assert.ok(html.includes("国土数値情報（行政区域データ）"), path + " に出典が無い");
  }
  for (const p of prefPages) assert.ok(one(p.html, /<h1>(.*?)<\/h1>/g).startsWith(p.name + "の<wbr>"), p.path);
});

test("都道府県のページ：題名・説明文・見出しがほかのページと重ならない", () => {
  const home = readFileSync(new URL("../index.html", import.meta.url), "utf-8");
  for (const pattern of [TITLE, /<meta name="description" content="(.*?)">/g]) {
    const found = [home, ...pages.values()].map(html => one(html, pattern));
    assert.equal(new Set(found).size, 49); assert.ok(found.every(Boolean));
  }
  assert.equal(new Set([...pages.values()].map(html => one(html, /<h1>(.*?)<\/h1>/g))).size, 48);
});

test("都道府県のページ：リンク先の地図とページが実在する", () => {
  const maps = new Map(["1950", "2026"].map(year => [year, catalog(year)]));
  for (const [path, html] of pages) for (const href of all(html, /href="(\/(?!\/)[^"]*)"/g)) {
    const at = path + " → " + href;
    if (href.startsWith("/pref/")) { assert.ok(pages.has(href), at); continue; }
    if (!href.startsWith("/#/")) { assert.ok(href === "/" || existsSync(new URL("../public" + href, import.meta.url)), at); continue; }
    const time = /^\/#\/time(?:\/((?:pref|region)-\d+))?$/.exec(href), map = /^\/#\/(play|look|quiz)\/(\d{4})\/([a-z0-9-]+)(?:\/([a-z]+))?$/.exec(href);
    assert.ok(time || map, at);
    const year = map?.[2] ?? "2026", id = map?.[3] ?? time?.[1] ?? "japan";
    assert.ok(Object.hasOwn(maps.get(year) ?? {}, id), at);
    assert.ok(existsSync(new URL(`./maps/${year}/${id.startsWith("city-") ? "pref-" + id.slice(5, 7) : id}.json`, import.meta.url)), at);
    if (map) assert.equal(map[1] === "play" ? levels.includes(map[4] as typeof levels[number]) : map[4] === undefined, true, at);
  }
  const linked = new Set(all(pages.get("/pref/")!, /href="(\/pref\/[a-z]+\/)"/g));
  assert.deepEqual([...linked].sort(), prefPages.map(p => p.path).sort());
  // ホームと都道府県ランキングから一覧へ行ける
  for (const file of ["home.ts", "rank.ts"]) assert.ok(readFileSync(new URL(file, import.meta.url), "utf-8").includes('href="/pref/"'), file);
});

test("都道府県のページ：市区町村の数・表・地図が遊ぶ地図のカタログに合う", () => {
  const now = catalog("2026");
  for (const { code, path, html } of prefPages) {
    const n = now["pref-" + code], ids = all(html, /<tr id="m(\d{5})">/g), names = all(html, /<tr id="m\d{5}"><th scope="row">(.*?)<\/th>/g);
    assert.equal(ids.length, n, path); assert.equal(new Set(ids).size, n, path);
    assert.ok(one(html, TITLE).includes(`（${n}市`), path);
    assert.deepEqual([...new Set(all(html, /<title>([^<]*)<\/title><\/path>/g))].sort(), names.sort(), path + " の地図に出ない市区町村がある");
    assert.ok(!/undefined|NaN|\[object/.test(html), path);
  }
  const total = prefPages.reduce((sum, { code }) => sum + now["pref-" + code], 0);
  assert.ok(pages.get("/pref/")!.includes(`全国で ${total} の市区町村`));
});

test("都道府県のページ：湖・町と村の読み分け・白地図の印刷", () => {
  const html = (path: string) => pages.get(path)!, lakes = (path: string) => all(html(path), /<path class="lake" d="([^"]+)"/g).length;
  assert.equal(lakes("/pref/shiga/"), 1); assert.equal(lakes("/pref/okinawa/"), 0); // 琵琶湖が陸にならない
  assert.ok(html("/pref/nagano/").includes("<p>町の読みは「まち」が 22、「ちょう」が 1（阿南町）です。村の読みは、35 村とも「むら」です。</p>"));
  assert.ok(html("/pref/okinawa/").includes("<p>町の読みは、11 町とも「ちょう」です。村の読みは、19 村とも「そん」です。</p>"));
  for (const { code } of PREFECTURES) for (const g of json(`2026/pref-${code}.json`).objects.pieces.geometries) {
    const { name, yomi } = g.properties;
    if (/[町村]$/.test(name)) assert.match(yomi, name.endsWith("町") ? /(?:まち|ちょう)$/ : /(?:むら|そん)$/, name);
  }
  // インラインのスクリプトは nginx の Content-Security-Policy で動かないので、外のファイルから読む
  for (const p of prefPages) {
    assert.equal(all(p.html, /<button class="(print)"/g).length, 1); assert.equal(one(p.html, /<script src="(.*?)">/g), "/print.js");
    assert.equal(one(p.html, /data-title="(.*?)"/g), one(p.html, /<h1>(.*?)<\/h1>/g).replace("<wbr>", "").replace("パズル", "の白地図"));
  }
  assert.ok(!pages.get("/pref/")!.includes("<script src")); assert.ok(existsSync(new URL("../public/print.js", import.meta.url)));
});

test("都道府県のページ：政令市の区は、市のある 15 道府県のページに 171 区ぶん読みが出て、パズルへ行ける", () => {
  const owners = prefPages.filter(p => p.html.includes('<section id="wards">')), wards = Object.entries(catalog("2026")).filter(([id]) => id.startsWith("ward-"));
  assert.deepEqual(owners.map(p => p.code), [...new Set(wards.map(([id]) => id.slice(5, 7)))].sort());
  assert.equal(wards.length, 20); assert.equal(owners.length, 15);
  const names = owners.flatMap(p => all(p.html, /<ul class="list names">(.*?)<\/ul>/g).flatMap(list => all(list, /<li>([^<]+区)<small>[ぁ-ん]+く<\/small>/g)));
  assert.equal(names.length, 171);
  for (const [id, n] of wards) {
    const link = `href="/#/play/2026/${id}/easy"`;
    assert.ok(owners.some(p => p.code === id.slice(5, 7) && p.html.includes(link) && p.html.includes(`の ${n} 区を組む`)), id); assert.ok(pages.get("/pref/")!.includes(link), id);
  }
});

test("都道府県のページ：離島はどれも 1 つの枠に入り、本土の枠を広げない", () => {
  for (const { code } of PREFECTURES) {
    const topo = json(`2026/pref-${code}.json`), frames = framesOf(code, topo);
    assert.equal(frames.length, { "13": 4, "46": 3, "47": 8 }[code] ?? 1);
    assert.ok(frames.every(f => f.parts.length), code);
    for (const g of topo.objects.pieces.geometries) {
      const held = frames.flatMap(f => f.parts.filter(([town]) => town.id === g.properties.id).flatMap(([, at]) => at)).sort((a, b) => a - b);
      assert.deepEqual(held, (g.type === "Polygon" ? [0] : g.arcs.map((_: unknown, i: number) => i)), g.properties.name);
    }
  }
  // 最初の枠の大きさ（余白つき）。沖縄県は本島とまわりの島だけにする
  const size = (path: string) => one(pages.get(path)!.split("<ul>")[0], /<figure class="map [^>]*><svg viewBox="(.*?)"/g).split(" ").slice(2).map(Number);
  for (const [path, limit] of [["/pref/tokyo/", 1030], ["/pref/kagoshima/", 1030], ["/pref/okinawa/", 600]] as const) assert.ok(Math.max(...size(path)) < limit, path);
});
