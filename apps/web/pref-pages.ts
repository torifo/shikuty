import { readFileSync } from "node:fs";
import { geoPath } from "d3";
import { feature, mesh } from "topojson-client";
import type { GeometryCollection, MultiPolygon, Polygon, Topology } from "topojson-specification";
import type { Plugin } from "vite";
import type { Areas } from "./src/areas.ts";
import { lakesOn, type Lake } from "./src/lakes.ts";
import { PREFECTURES } from "./src/prefectures.ts";
import { REGIONS } from "./src/regions.ts";
import { contains, type Point } from "./src/rules.ts";
import { WARD_CITIES } from "./src/ward-cities.ts";

// 都道府県ごとの読みもののページ（/pref/<ローマ字>/）と、その一覧（/pref/）、サイトマップを、ビルドのときに地図データから作る。
// 遊ぶ画面は # の後ろで切り替わり、Google からは 1 ページにしか見えない。「長野県 市町村 パズル」のように県の名前で探す人は、ここで受ける
const SITE = "https://shikuty.opus.riumu.net";
const NOW = "2026", PAST = "1950";
const ROMAJI = "hokkaido aomori iwate miyagi akita yamagata fukushima ibaraki tochigi gunma saitama chiba tokyo kanagawa niigata toyama ishikawa fukui yamanashi nagano gifu shizuoka aichi mie shiga kyoto osaka hyogo nara wakayama tottori shimane okayama hiroshima yamaguchi tokushima kagawa ehime kochi fukuoka saga nagasaki kumamoto oita miyazaki kagoshima okinawa".split(" ");

interface Town { id: string; name: string; yomi: string; c: number; of?: string; to?: string }
type Geometries = Omit<GeometryCollection<Town>, "geometries"> & { geometries: (Polygon<Town> | MultiPolygon<Town>)[] };
type MapFile = Topology<{ pieces: Geometries; context: Geometries }> & { view: [number, number]; merc: [number, number, number] };
type Box = [number, number, number, number];

// 本土や本島から遠い島は、別の枠に大きく出す。久米島町の硫黄鳥島のように 1 つの町でも島が離れているので、市町村ではなく島の位置（西・南・東・北の経度と緯度）で分ける
const ISLANDS: Record<string, [name: string, box: Box][]> = {
  "13": [["伊豆諸島（大島〜御蔵島）", [139, 33.8, 139.8, 34.9]], ["八丈島・青ヶ島", [139.6, 32.4, 139.9, 33.3]], ["小笠原諸島", [140.8, 26.5, 142.3, 27.8]]],
  "46": [["トカラ列島", [128.9, 28.7, 130, 30]], ["奄美群島", [128.3, 27, 130.1, 28.6]]],
  "47": [["久米島・慶良間諸島など", [126.7, 26.1, 127.6, 26.65]], ["宮古諸島", [124.6, 24.6, 125.5, 25]], ["八重山諸島", [122.9, 24, 124.4, 24.6]], ["南大東島・北大東島", [131, 25.8, 131.4, 26]],
    ["沖大東島", [131.1, 24.4, 131.3, 24.6]], ["尖閣諸島", [123.4, 25.6, 124.6, 26]], ["硫黄鳥島", [128.2, 27.8, 128.3, 27.9]]],
};

const read = <T>(path: string): T => JSON.parse(readFileSync(new URL("./src/maps/" + path, import.meta.url), "utf-8"));
const pathOf = (code: string) => `/pref/${ROMAJI[Number(code) - 1]}/`;
const text = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
// 見出しは「市区／町村」のように言葉の途中で折り返さない。折り返してよい所は「の」「：」のあとだけ（読点のあとは印が無くても折り返す）
const heading = (level: 1 | 2 | 3, s: string) => `<h${level}>${text(s).replace(/[の：]/g, "$&<wbr>")}</h${level}>`;
const fullName = (t: Town) => t.of ? `${t.name}（${t.of}）` : t.name;

function spaced(points: Point[], gap: number) {
  let last = points[0];
  return points.filter((p, i) => {
    if (i && i < points.length - 1 && Math.hypot(p[0] - last[0], p[1] - last[1]) < gap) return false;
    last = p; return true;
  });
}

// 今の市町村の区域は湖の水面まで含むので、県に入っている湖を重ねる。県の外の湖は、まわりの陸地を描かないので出さない
const lakes = read<Lake[]>("lakes.json");
function lakePath(topo: MapFile, whole: ReturnType<typeof polygonsOf>, gap: number) {
  const land = whole.flatMap(p => p.polygons) as Point[][][];
  return lakesOn(lakes, NOW, topo.merc, topo.view, .25).filter(rings => rings[0].some((p, i) => i % 8 === 0 && contains(land, p)))
    .flat().map(points => `M${spaced(points, gap).map(p => p.map(n => +n.toFixed(1)).join(" ")).join("L")}Z`).join("");
}

// 画面と同じ形のままだと 1 ページが重いので、境目の点を間引く。隣どうしが同じ線を使うので、すき間はできない
function thin(topo: MapFile, gap: number): MapFile {
  const { scale: [sx, sy], translate: [tx, ty] } = topo.transform!;
  const arcs = topo.arcs.map(arc => {
    let x = 0, y = 0;
    const points = arc.map(([dx, dy]): Point => [(x += dx) * sx + tx, (y += dy) * sy + ty]);
    return spaced(points, gap);
  });
  const { transform: _, ...rest } = topo;
  return { ...rest, arcs };
}

const polygonsOf = (topo: MapFile) => feature(topo, topo.objects.pieces).features.map(({ geometry: g, properties }) => ({ town: properties, polygons: (g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : []) }));
const shapeOf = (coordinates: number[][][][]) => ({ type: "MultiPolygon" as const, coordinates });

// 地図を、本土（本島）の枠と離島の枠に分ける。parts は [市町村, その枠に入る島] の組
export function framesOf(code: string, topo: MapFile) {
  const path = geoPath(), [mx, my, k] = topo.merc, R = 6378137, deg = 180 / Math.PI;
  const frames = [["", null], ...ISLANDS[code] ?? []].map(([name]) => ({ name: name as string, parts: [] as [Town, number[]][] }));
  for (const { town, polygons } of polygonsOf(topo)) {
    const homes = polygons.map(p => {
      const [x, y] = path.centroid(shapeOf([p])), lon = (mx + x / k) / R * deg, lat = (2 * Math.atan(Math.exp((my - y / k) / R)) - Math.PI / 2) * deg;
      return 1 + (ISLANDS[code] ?? []).findIndex(([, [west, south, east, north]]) => west <= lon && lon <= east && south <= lat && lat <= north);
    });
    frames.forEach((frame, i) => { const at = homes.flatMap((home, n) => home === i ? [n] : []); if (at.length) frame.parts.push([town, at]); });
  }
  return frames;
}

function drawMap(code: string, topo: MapFile, label: string) {
  const path = geoPath().digits(1), whole = polygonsOf(topo), frames = framesOf(code, topo);
  const pick = (from: typeof whole, parts: [Town, number[]][]) => parts.map(([town, at]) => ({ town, shape: shapeOf(from.find(f => f.town.id === town.id)!.polygons.filter((_, n) => at.includes(n))) }));
  let least = 0; // 小さな島が枠いっぱいに広がって大きく見えないよう、離島の枠は本土の枠の 3 分の 1 より狭くしない
  const svg = ({ name, parts }: typeof frames[number], i: number) => {
    const [[x, y], [right, bottom]] = path.bounds({ type: "GeometryCollection", geometries: pick(whole, parts).map(p => p.shape) });
    const w = Math.max(right - x, least), h = Math.max(bottom - y, least), size = Math.max(w, h), pad = size * (i ? .05 : .012);
    if (!i) least = size / 3;
    const small = thin(topo, size / 450), box = [(x + right - w) / 2 - pad, (y + bottom - h) / 2 - pad, w + 2 * pad, h + 2 * pad].map(v => +v.toFixed(1));
    const towns = pick(polygonsOf(small), parts).map(({ town, shape }) => `<path class="c${town.c % 5}" d="${path(shape)}"><title>${text(fullName(town))}</title></path>`).join("");
    const lines = i ? null : mesh(small, small.objects.pieces, (a, b) => a !== b);
    if (lines) lines.coordinates = lines.coordinates.filter(([[px, py]]) => x <= px && px <= right && y <= py && py <= bottom);
    const lake = i ? "" : lakePath(topo, whole, size / 450);
    return `<svg viewBox="${box.join(" ")}" role="img" aria-label="${i ? name + "の地図" : label}">${towns}${lake && `<path class="lake" d="${lake}"/>`}${lines ? `<path class="lines" d="${path(lines)}"/>` : ""}</svg>`;
  };
  const [main, ...islands] = frames.map(svg);
  const [[left, top], [right, bottom]] = path.bounds({ type: "GeometryCollection", geometries: pick(whole, frames[0].parts).map(p => p.shape) });
  return `<figure class="map ${right - left > bottom - top ? "wide" : "tall"}" data-title="${label.replace("の地図", "")}の白地図">${main}${islands.length ? `<ul>${islands.map((island, i) => `<li>${island}${frames[i + 1].name}</li>`).join("")}</ul><figcaption>遠い島は別の枠に出しています。枠ごとに縮尺が違います。</figcaption>` : ""}<button class="print" type="button" hidden>白地図を印刷する</button></figure>`;
}

function collect() {
  const towns = (year: string, code: string, kinds: ("pieces" | "context")[]) => {
    const { objects } = read<MapFile>(`${year}/pref-${code}.json`);
    return kinds.flatMap(kind => objects[kind].geometries.flatMap(g => g.properties?.id ? [g.properties] : []));
  };
  // 今の市区町村 → 1950年にそこにあった市区町村。県をまたいで合併した町村は、合併先の県の context にいる
  const before = new Map<string, Map<string, Town>>();
  for (const { code } of PREFECTURES) for (const t of towns(PAST, code, ["pieces", "context"])) {
    if (!before.has(t.to!)) before.set(t.to!, new Map());
    before.get(t.to!)!.set(t.id, t);
  }
  const ranking = read<Record<string, [number, number]>>("ranking.json"), areas = read<Areas>("areas.json");
  const cityMaps = read<Record<string, number>>(`${PAST}/catalog.json`), maps = read<Record<string, number>>(`${NOW}/catalog.json`);
  const wards = Object.entries(WARD_CITIES).map(([id, name]) => ({ id, name, towns: read<MapFile>(`${NOW}/ward-${id}.json`).objects.pieces.geometries.map(g => g.properties!) }));
  const lost = (code: string) => ranking[code][0] - ranking[code][1];
  return PREFECTURES.map(({ code, name }) => {
    const now = towns(NOW, code, ["pieces"]);
    const kinds = ["市", "区", "町", "村"].map(kind => ({ kind, n: now.filter(t => t.name.endsWith(kind)).length })).filter(k => k.n);
    return {
      code, name, now, kinds, unit: kinds.map(k => k.kind).join(""), before, cityMaps, areas: areas[code],
      then: ranking[code][0], lostRank: 1 + PREFECTURES.filter(p => lost(p.code) > lost(code)).length, lost: lost(code),
      region: REGIONS.findIndex(r => r.prefCodes.includes(code)), maps, wards: wards.filter(w => w.id.startsWith(code)),
    };
  });
}
type Pref = ReturnType<typeof collect>[number];

// 色と文字は遊ぶ画面と同じ変数を使う
const tokens = () => /:root \{[\s\S]*?\n\}/.exec(readFileSync(new URL("./src/style.css", import.meta.url), "utf-8"))![0];
const css = () => `${tokens()}
*{box-sizing:border-box}body{margin:0;line-height:1.8}main{width:min(100%,1040px);margin:auto;padding:20px clamp(16px,4vw,40px) 40px}
a{color:var(--main);text-underline-offset:.22em}:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
nav{font-size:14px;color:var(--sub)}nav a{display:inline-block;padding:8px 0}
h1,h2,h3{font-family:var(--head);line-height:1.4;text-wrap:balance;word-break:keep-all;overflow-wrap:anywhere}h1{margin:12px 0;color:var(--main);font-size:clamp(28px,6vw,44px)}h2{margin:44px 0 12px;font-size:24px}h3{margin:24px 0 8px;font-size:17px}p{margin:0 0 12px}
.top{display:grid;gap:24px;align-items:start}@media(min-width:760px){.top{grid-template-columns:1fr 1fr}}
.map{margin:0}.map svg{display:block;width:100%;max-height:520px;padding:8px;border:1px solid var(--line);border-radius:var(--r);background:var(--sea)}
.map .lake{fill:var(--lake);fill-rule:evenodd}.map .lines{fill:none}.map .lines,.map li path{stroke:var(--edge);stroke-width:.75px;stroke-linejoin:round;vector-effect:non-scaling-stroke}.map li path{stroke-width:.5px}${[0, 1, 2, 3, 4].map(i => `.c${i}{fill:var(--c${i})}`).join("")}
.map ul{display:grid;grid-template-columns:repeat(auto-fit,minmax(104px,1fr));gap:10px 8px;margin:8px 0 0;padding:0;list-style:none}.map li,figcaption{font-size:13px;line-height:1.5;color:var(--sub)}.map li{word-break:keep-all;overflow-wrap:anywhere}.map li svg{aspect-ratio:1;margin-bottom:4px;padding:2px}figcaption{margin-top:8px}
.print{min-height:46px;margin-top:10px;padding:0 16px;border:1px solid var(--main);border-radius:var(--r);background:var(--card);color:var(--main);font:inherit;font-size:15px;font-weight:700;cursor:pointer}
.go{display:flex;flex-wrap:wrap;gap:10px;margin:18px 0}.go a{display:inline-flex;align-items:center;min-height:48px;padding:0 18px;border:1px solid var(--main);border-radius:var(--r);background:var(--card);font-weight:700;text-decoration:none}.go .first{background:var(--main);color:var(--white)}
table{width:100%;border-collapse:collapse;background:var(--card);font-size:15px}th,td{padding:8px 10px;border:1px solid var(--line);text-align:left;vertical-align:top}thead th{background:var(--plate);font-size:13px;white-space:nowrap}tbody th{width:9.5em}td:nth-child(2){width:11em;color:var(--sub)}
@media(max-width:560px){table{font-size:14px}table,tbody{display:block}thead{display:none}tbody tr{display:grid;grid-template-columns:auto 1fr;gap:0 10px;padding:8px 10px;border-bottom:1px solid var(--line)}tbody th,td,td:nth-child(2){width:auto;padding:0;border:0}td:nth-child(3){grid-column:1/-1;font-size:13px}td:nth-child(3)::before{content:"1950年は "}.go a{padding:0 14px}}
ul.list{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;margin:0;padding:0;list-style:none}.list a{display:block;padding:10px 12px;border:1px solid var(--line);border-radius:var(--r);background:var(--card);font-weight:700;text-decoration:none}.list small{display:block;color:var(--sub);font-weight:500}ul.names{grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:2px 8px}.names li{padding:4px 0;border-bottom:1px solid var(--line);line-height:1.5}
footer,.note{font-size:13px;color:var(--sub)}footer{margin-top:48px;padding-top:16px;border-top:1px solid var(--line)}
@page{margin:12mm}@page tall{size:A4 portrait}@page wide{size:A4 landscape}
@media print{nav,.go,.print{display:none}body{background:none}main{width:auto;padding:0}
.blank main:has(.tall){page:tall}.blank main:has(.wide){page:wide}.blank main>:not(.top,footer),.blank .top>div{display:none}.blank .top{display:block}
.blank .map::before{content:attr(data-title);display:block;margin-bottom:4mm;font:700 16pt var(--head)}.blank .map>svg{height:235mm;max-height:none}.blank .wide>svg{height:150mm}
.blank .map:has(ul)>svg{height:180mm}.blank .wide:has(ul)>svg{height:98mm}.blank .map ul{grid-template-columns:repeat(7,1fr);gap:2mm}.blank .map:not(:has(li:nth-child(4))) ul{grid-template-columns:repeat(3,42mm)}
.blank .map svg{padding:0;border:0;background:none}.blank .map li svg{border:.2mm solid #999}.blank .map path{fill:#fff;stroke:#000;stroke-width:.25mm}.blank .map .lake{fill:#ddd;stroke-width:.15mm}.blank .map .lines{fill:none}
.blank footer{margin-top:3mm;padding-top:2mm;font-size:7pt;line-height:1.5}}`;

function page({ path, title, description, crumbs, body }: { path: string; title: string; description: string; crumbs: [string, string][]; body: string }) {
  const trail = { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: crumbs.map(([name, href], i) => ({ "@type": "ListItem", position: i + 1, name, item: SITE + href })) };
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}｜シクティ</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${SITE}${path}">
<meta name="theme-color" content="#f7f3e8">
<meta property="og:title" content="${title}｜シクティ">
<meta property="og:description" content="${description}">
<meta property="og:type" content="article">
<meta property="og:url" content="${SITE}${path}">
<meta property="og:image" content="${SITE}/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Shippori+Mincho:wght@700&amp;family=Zen+Kaku+Gothic+New:wght@500;700&amp;display=swap" rel="stylesheet">
<script type="application/ld+json">${JSON.stringify(trail)}</script>
<style>${css()}</style>
</head>
<body>
<main>
<nav aria-label="いまの場所">${crumbs.map(([name, href], i) => i < crumbs.length - 1 ? `<a href="${href}">${name}</a> › ` : name).join("")}</nav>
${body}
<footer>地図：「<a href="https://nlftp.mlit.go.jp/ksj/">国土数値情報（行政区域データ）</a>」（国土交通省、2026年1月1日と1950年10月1日の時点）を加工して作成。読み：総務省「<a href="https://www.soumu.go.jp/denshijiti/code.html">全国地方公共団体コード</a>」。地域の分け方：気象庁「<a href="https://www.jma.go.jp/jma/kishou/know/saibun/">全国の細分区域</a>」を加工して作成。一部の小さな島は省いています。</footer>
</main>${body.includes('class="print"') ? '\n<script src="/print.js"></script>' : ""}
</body>
</html>
`;
}

// 町と村の読み分け。「まち」と「ちょう」、「むら」と「そん」は県ごとに偏りがあり、少ないほうは名前も出す
function endings(now: Town[]) {
  return ([["町", ["まち", "ちょう"]], ["村", ["むら", "そん"]]] as const).map(([kind, ends]) => {
    const all = now.filter(t => t.name.endsWith(kind)), groups = ends.map(end => ({ end, towns: all.filter(t => t.yomi.endsWith(end)) })).filter(g => g.towns.length).sort((a, b) => b.towns.length - a.towns.length);
    if (groups.length < 2) return all.length > 1 ? `${kind}の読みは、${all.length} ${kind}とも「${groups[0].end}」です。` : "";
    const [many, few] = groups;
    return `${kind}の読みは「${many.end}」が ${many.towns.length}、「${few.end}」が ${few.towns.length}${few.towns.length <= 8 ? `（${few.towns.map(fullName).join("、")}）` : ""}です。`;
  }).join("");
}

function prefPage(p: Pref) {
  const n = p.now.length, kind = p.unit.includes("区") ? "市区町村" : "市町村", key = "pref-" + p.code;
  const olds = (id: string) => [...p.before.get(id)?.values() ?? []];
  const total = p.now.reduce((sum, t) => sum + olds(t.id).length, 0);
  const merged = p.now.filter(t => olds(t.id).length > 1).sort((a, b) => olds(b.id).length - olds(a.id).length);
  const playable = merged.filter(t => "city-" + t.id in p.cityMaps).slice(0, 6);
  const row = (t: Town) => {
    const list = olds(t.id), same = list.length === 1 && list[0].name === t.name;
    return `<tr id="m${t.id}"><th scope="row">${text(fullName(t))}</th><td>${text(t.yomi)}</td><td>${!list.length ? "地図に無い" : same ? "同じ" : `${list.length > 1 ? `<b>${list.length}</b>：` : ""}${list.map(o => text(fullName(o))).join("、")}`}</td></tr>`;
  };
  const groups = p.areas.flatMap(([, cells]) => cells).map(([name, ids]) => ({ name, towns: p.now.filter(t => ids.includes(t.id.slice(2))) })).filter(g => g.towns.length);
  const lead = merged[0];
  return page({
    path: pathOf(p.code),
    title: `${p.name}の${kind}パズル・地図と読み方の一覧（${n}${p.unit}）`,
    description: `${p.name}の${n}${p.unit}を地図に置いて覚える、無料のパズル。登録なしで、スマホでも PC でもブラウザですぐ遊べます。全${kind}の読み方と、1950年にどんな町や村だったかの一覧つき。場所当てクイズと白地図の印刷もあります。${p.wards.length ? `${p.wards.map(w => w.name).join("・")}の区のパズルもあります。` : ""}`,
    crumbs: [["シクティ", "/"], ["都道府県の一覧", "/pref/"], [p.name, pathOf(p.code)]],
    body: `<div class="top"><div>
${heading(1, `${p.name}の${kind}パズル`)}
<p>${p.name}の ${n} ${p.unit}（${p.kinds.map(k => `${k.kind} ${k.n}`).join("・")}）のピースを、地図の正しい場所に置いて組み立てます。無料・登録なしで、ブラウザですぐ遊べます。</p>
<div class="go"><a class="first" href="/#/play/${NOW}/${key}/easy">${p.name}のパズルを始める</a><a href="/#/quiz/${NOW}/${key}">場所当てクイズ</a><a href="/#/look/${NOW}/${key}">完成した地図を見る</a></div>
<p>1920年に ${p.then} あった${kind}は、いま ${n}。${p.lost > 0 ? `差し引き ${p.lost} 減り、減った数は全国で ${p.lostRank} 番目です。` : ""}<a href="/#/time/${key}">合併で境目が変わる様子を見る</a></p>${p.code === "01" ? `\n<p class="note">北方領土の 6 村を含みます。</p>` : ""}${p.wards.length ? `\n<p class="note">政令指定都市は、区に分けず 1 つに数えています。区は<a href="#wards">市ごとのパズル</a>で組めます。</p>` : ""}
</div>${drawMap(p.code, read<MapFile>(`${NOW}/${key}.json`), `${p.name}の${kind}の地図`)}</div>
${p.wards.length ? `<section id="wards">${heading(2, `${p.wards.map(w => w.name).join("・")}の区のパズル`)}
<p>${p.wards.length > 1 ? "それぞれの市" : p.wards[0].name}だけの地図で、区のピースを組み立てます。</p>
<div class="go">${p.wards.map(w => `<a href="/#/play/${NOW}/ward-${w.id}/easy">${w.name}の ${w.towns.length} 区を組む</a>`).join("")}</div>
${p.wards.map(w => `${heading(3, `${w.name}の ${w.towns.length} 区と読み方`)}
<ul class="list names">${w.towns.map(t => `<li>${text(t.name)}<small>${text(t.yomi)}</small></li>`).join("")}</ul>`).join("\n")}</section>` : ""}
${playable.length ? `${heading(2, "昔の町や村で、今の市を組む")}
<p>${lead.name}のある場所には、1950年には ${olds(lead.id).length} の市町村がありました。昔の市町村のピースで、今の 1 つの市や町を組むパズルもあります。</p>
<ul class="list">${playable.map(t => `<li><a href="/#/play/${PAST}/city-${t.id}/easy">${t.name}<small>${p.cityMaps["city-" + t.id]} ピース</small></a></li>`).join("")}</ul>` : ""}
${heading(2, `${p.name}の${kind}の読み方と、1950年の${kind}`)}
<p>いまの ${n} ${p.unit}の範囲には、1950年10月1日の時点で ${total} の市区町村がありました。昔の市区町村は、いまの区域でいちばん広く重なる所に入れています。</p>${endings(p.now) && `\n<p>${text(endings(p.now))}</p>`}
${groups.map(g => `${heading(3, g.name)}
<table><thead><tr><th scope="col">いま</th><th scope="col">読み方</th><th scope="col">1950年の市区町村</th></tr></thead><tbody>${g.towns.map(row).join("")}</tbody></table>`).join("\n")}
${heading(2, REGIONS[p.region].name === "北海道" ? "ほかの都道府県" : `${REGIONS[p.region].name}のほかの都道府県`)}
${prefList(REGIONS[p.region].prefCodes.length > 1 ? REGIONS[p.region].prefCodes.filter(c => c !== p.code) : ["02", "05", "03"], p.maps)}
<div class="go"><a href="/pref/">47 都道府県の一覧</a><a href="/#/play/${NOW}/region-${p.region + 1}/easy">${REGIONS[p.region].name}をまとめて組む（${p.maps["region-" + (p.region + 1)]} ピース）</a></div>`,
  });
}

const prefList = (codes: string[], maps: Record<string, number>) => `<ul class="list">${codes.map(code => `<li><a href="${pathOf(code)}">${PREFECTURES[Number(code) - 1].name}<small>${maps["pref-" + code]} ピース</small></a></li>`).join("")}</ul>`;

function indexPage(all: Pref[]) {
  const n = all.reduce((sum, p) => sum + p.now.length, 0), { maps } = all[0];
  return page({
    path: "/pref/",
    title: `市区町村パズル：47 都道府県の一覧（無料・ブラウザ）`,
    description: `都道府県を選んで、市区町村のピースを地図に置く無料のパズル。登録なしでブラウザですぐ遊べます。全国 ${n} 市区町村の読み方と、1950年にどんな町や村だったかも都道府県ごとに見られます。`,
    crumbs: [["シクティ", "/"], ["都道府県の一覧", "/pref/"]],
    body: `${heading(1, "市区町村パズル：47 都道府県の一覧")}
<p>都道府県を選ぶと、その市区町村のパズルと、読み方・1950年の市区町村の一覧が開きます。全国で ${n} の市区町村があります。政令指定都市は 1 つ、東京の 23 区は 1 区ずつ数え、北海道は北方領土の 6 村を含みます。</p>
<div class="go"><a class="first" href="/#/play/${NOW}/japan/easy">47 都道府県のパズルを始める</a><a href="/#/time">1920年からの合併を見る</a></div>
${heading(2, "政令指定都市の区")}
<p>20 の政令指定都市は、市ごとの地図で区を組めます。</p>
<ul class="list">${all.flatMap(p => p.wards).map(w => `<li><a href="/#/play/${NOW}/ward-${w.id}/easy">${w.name}<small>${w.towns.length} 区</small></a></li>`).join("")}</ul>
${REGIONS.map((r, i) => `${heading(2, r.name)}\n${prefList(r.prefCodes, maps)}${r.prefCodes.length > 1 ? `\n<div class="go"><a href="/#/play/${NOW}/region-${i + 1}/easy">${r.name}をまとめて組む（${maps["region-" + (i + 1)]} ピース）</a></div>` : ""}`).join("\n")}`,
  });
}

export function buildPages() {
  const all = collect();
  const pages = new Map([["/pref/", indexPage(all)], ...all.map(p => [pathOf(p.code), prefPage(p)] as const)]);
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${["/", ...pages.keys()].map(path => `  <url><loc>${SITE}${path}</loc></url>\n`).join("")}</urlset>\n`;
  return { pages, sitemap };
}

export function prefPages(): Plugin {
  return {
    name: "pref-pages",
    generateBundle() {
      const { pages, sitemap } = buildPages();
      for (const [path, source] of pages) this.emitFile({ type: "asset", fileName: path.slice(1) + "index.html", source });
      this.emitFile({ type: "asset", fileName: "sitemap.xml", source: sitemap });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const source = req.url?.startsWith("/pref/") ? buildPages().pages.get(req.url.split("?")[0]) : undefined;
        if (!source) return next();
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(source);
      });
    },
  };
}
