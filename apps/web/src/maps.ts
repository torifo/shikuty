import { geoPath } from "d3";
import { feature, merge, mesh, neighbors } from "topojson-client";
import type { Topology, GeometryCollection, Polygon as TopoPolygon, MultiPolygon } from "topojson-specification";
import { shape, type Level, type Point, type Polygon } from "./rules.ts";
import { lakePath, loadLakes } from "./lakes.ts";
import { PREFECTURES } from "./prefectures.ts";
import { REGIONS } from "./regions.ts";
import { WARD_CITIES } from "./ward-cities.ts";

// 年ごとのフォルダー maps/<年>/ から、年の一覧と各年のカタログ・注記を拾う
// import.meta.glob は Vite の外（node の試験）では呼べないので、使う所で呼ぶ
const catalogs = () => import.meta.glob<Record<string, number>>("./maps/*/catalog.json", { eager: true, import: "default" });
const eraNotes = () => import.meta.glob<{ date?: string; note?: string; cities?: Record<string,string> }>("./maps/*/era.json", { eager: true, import: "default" });
export const years = () => Object.keys(catalogs()).map(path => path.split("/")[2]).sort();
// 年の無いルートと、年を持たなかった頃の保存は 2026 のもの
export const LEGACY_YEAR = "2026";
export const latestYear = () => years().at(-1)!;
export const validYear = (year: string) => years().includes(year);
const eraNote = (year: string) => eraNotes()[`./maps/${year}/era.json`];
export const yearLabel = (year: string) => year + "年版" + (eraNote(year)?.note ? "（" + eraNote(year)!.note + "）" : "");
export const yearDate = (year: string) => eraNote(year)?.date ?? year + "年1月1日";

interface Properties { id: string; name: string; yomi: string; c: number; of?: string; now?: string; to?: string; subpref?: string } // 北海道の振興局（昔の年は支庁）
type Rect = [number, number, number, number];
interface MapFile extends Topology<{ pieces: { type: "GeometryCollection"; geometries: (TopoPolygon<Properties> | MultiPolygon<Properties>)[] }; context: GeometryCollection }> {
  groups: { name: string; yomi: string; ids: string[] }[];
  view: Point; merc: [number, number, number]; frame?: Rect; insets: { box: Rect }[];
}
export const counts = (year: string): Record<string, number> => catalogs()[`./maps/${year}/catalog.json`];
export const validMap = (year: string, id: string) => validYear(year) && Object.hasOwn(counts(year), id);
// 昔の県はパズルには多すぎるものがある。見るだけなら全部の県を開ける
export const lookable = (year: string, id: string) => validMap(year, id) || (validYear(year) && PREFECTURES.some(p => "pref-" + p.code === id));
export const isCity = (id: string) => id.startsWith("city-");
export const isWards = (id: string) => id.startsWith("ward-"); // 政令市の区の地図。ward-14100 は横浜市の 18 区
export const isArea = (id: string) => id.startsWith("area-"); // 地方の制覇の地図。area-4 は中部地方の 9 県
export const cityIds = (year: string) => Object.keys(counts(year)).filter(isCity).sort();
export const wardIds = (year: string) => Object.keys(counts(year)).filter(isWards).sort();
// 市の地図（今の市・政令市の区）がどの県にあるか
export const prefOf = (id: string) => "pref-" + id.slice(5,7);
export const regionId = (code: string) => "region-" + (1 + REGIONS.findIndex(r => r.prefCodes.includes(code)));
export function mapName(id: string) {
  if (id === "japan") return "全国";
  if (isCity(id)) return Object.values(eraNotes()).map(era => era.cities?.[id.slice(5)]).find(name => name !== undefined)!;
  if (isWards(id)) return WARD_CITIES[id.slice(5)];
  if (id.startsWith("pref-")) return PREFECTURES.find(p => p.code === id.slice(5))!.name;
  const name = REGIONS[Number(id.split("-")[1]) - 1].name;
  return name === "北海道" ? name : name + "地方";
}

// 画面の見出しと送る文に使う名前。市の名前だけだと「今の市」の地図と区別がつかない
export const mapTitle = (id: string) => mapName(id)+(isWards(id) ? "の区" : "");

export async function loadMap(year: string, id: string, signal: AbortSignal) {
  const urls = import.meta.glob<string>("./maps/*/*.json", { query: "?url", import: "default", eager: true });
  const file = isCity(id) ? prefOf(id) : isArea(id) ? "japan" : id;
  loadLakes().catch(() => {}); // 地図と並べて取りに行く
  const res = await fetch(urls[`./maps/${year}/${file}.json`], { signal });
  if (!res.ok) throw Error("map");
  const topo: MapFile = await res.json();
  signal.throwIfAborted();
  const data = decodeMap(isCity(id) ? cropCity(topo,id.slice(5),mapName(id)) : isArea(id) ? cropArea(topo,id) : topo,id);
  const lakes = await lakePath(year,data.merc,data.view);
  signal.throwIfAborted();
  return { year, id, lakes, ...data };
}

export function cropCity(topo: MapFile, code: string, name: string): MapFile {
  const cut = crop(topo, p => p.to === code);
  return { ...cut, groups: [{ name, yomi: name, ids: cut.objects.pieces.geometries.map(g => g.properties!.id) }] };
}
// 地方の県だけにする。東京の小笠原のような遠い島で小さくならないよう、はじめは各県のいちばん大きい陸を収める
export function cropArea(topo: MapFile, id: string): MapFile {
  const codes = REGIONS[Number(id.slice(5)) - 1].prefCodes, cut = crop(topo, p => codes.includes(p.id)), path = geoPath();
  const lands = feature(cut, cut.objects.pieces).features.map(({ geometry: g }) => {
    const parts = (g.type === "MultiPolygon" ? g.coordinates : g.type === "Polygon" ? [g.coordinates] : []) as Polygon[];
    return parts.map(coordinates => ({ type: "Polygon" as const, coordinates })).reduce((a,b) => path.area(a) >= path.area(b) ? a : b);
  });
  const [[x,y],[right,bottom]] = path.bounds({ type: "GeometryCollection", geometries: lands });
  return { ...cut, frame: [x,y,right-x,bottom-y] };
}
function crop(topo: MapFile, keep: (p: Properties) => boolean): MapFile {
  const { pieces, context } = topo.objects;
  // 県をまたいで入った町村は、context のほうに to を持って入っている
  const all = [...pieces.geometries, ...context.geometries as typeof pieces.geometries];
  const kept = (g: typeof all[number]) => !!g.properties?.id && keep(g.properties);
  const geometries = all.filter(kept);
  const others = all.filter(g => !kept(g)).map(g => ({ ...g, properties: {} }));
  const collection = { ...pieces, geometries };
  const [[x,y],[right,bottom]] = geoPath().bounds(feature(topo,collection));
  const w = right-x, h = bottom-y, s = 1000/Math.max(w,h);
  const { scale: [sx,sy], translate: [tx,ty] } = topo.transform!;
  const [mx,my,k] = topo.merc;
  const { frame: _frame, ...rest } = topo;
  return { ...rest,
    objects: { pieces: collection, context: { ...context, geometries: others } },
    transform: { scale: [sx*s,sy*s], translate: [(tx-x)*s,(ty-y)*s] },
    view: [Math.round(w*s*10)/10,Math.round(h*s*10)/10],
    merc: [mx+x/k,my-y/k,k*s], insets: [],
    groups: [] };
}

const codeOf = (g: { properties?: unknown }) => (g.properties as Properties).id.slice(0,2);

export function decodeMap(topo: MapFile, id: string) {
  const path = geoPath().digits(2);
  const collection = topo.objects.pieces;
  const pieces = feature(topo, collection).features.map(f => {
    const g = f.geometry;
    if (g.type !== "Polygon" && g.type !== "MultiPolygon") throw Error("geometry");
    const polygons = (g.type === "Polygon" ? [g.coordinates] : g.coordinates) as Polygon[];
    const { thumbnail, ...metrics } = shape(polygons);
    return { ...f.properties, ...metrics, polygons, d: path(g)!, thumb: path({ type: "MultiPolygon", coordinates: thumbnail })! };
  });
  return { pieces, groups: topo.groups, view: topo.view, frame: topo.frame ?? [0,0,...topo.view] as Rect, merc: topo.merc, insets: topo.insets,
    plate: path(merge(topo, collection.geometries))!, slots: path(mesh(topo, collection, (a,b) => a !== b)) ?? "",
    // ids のピースをまとめた外周だけの線（トレイで選んだ地域を地図で囲む）
    border: (ids: ReadonlySet<string>) => {
      const has = (g: object) => ids.has((g as { properties: Properties }).properties.id);
      return path(mesh(topo, collection, (a,b) => a === b ? has(a) : has(a) !== has(b))) ?? "";
    },
    // 地方の地図の県境
    borders: path(mesh(topo, collection, (a,b) => a !== b && id.startsWith("region-") && codeOf(a) !== codeOf(b))) ?? "",
    context: path(feature(topo, topo.objects.context)) ?? "",
    neighbors: neighbors(collection.geometries) }; // 全国は「となりの県」、どの地図もヒントの範囲に使う
}
export type MapData = Awaited<ReturnType<typeof loadMap>>;
export type Piece = MapData["pieces"][number];

// 県名を添えるのは、いくつも県がある地方を EASY で遊ぶときだけ
export const prefNote = (p: Piece, map: string, level?: Level) => level === "easy" && map.startsWith("region-") && REGIONS[Number(map.slice(7))-1].prefCodes.length > 1 ? mapName("pref-"+p.id.slice(0,2)) : "";
export function pieceName(p: Piece) {
  return p.of ? p.name + "（" + p.of + "）" : p.name;
}

export function openMap(host: HTMLElement, year: string, id: string, signal: AbortSignal, ready: (data: MapData) => void) {
  async function run() {
    host.innerHTML = '<p class="load" role="status">地図を読み込み中…</p>';
    let data: MapData;
    try { data = await loadMap(year, id, signal); }
    catch {
      if (signal.aborted) return;
      host.innerHTML = '<div class="load" role="status">地図を読み込めませんでした<button>もう一度読み込む</button></div>';
      host.querySelector("button")!.addEventListener("click", run, { once: true, signal });
      return;
    }
    if (signal.aborted) return;
    host.replaceChildren();
    ready(data);
  }
  void run();
}
