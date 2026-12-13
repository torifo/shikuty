import { geoPath } from "d3";
import { feature, merge, mesh, neighbors } from "topojson-client";
import type { Topology, GeometryCollection, Polygon as TopoPolygon, MultiPolygon } from "topojson-specification";
import { insetOrder, shape, type Point, type Polygon } from "./rules.ts";
import { PREFECTURES } from "./prefectures.ts";
import { REGIONS } from "./regions.ts";

// 年ごとのフォルダー maps/<年>/ から、年の一覧と各年のカタログ・注記を拾う
// import.meta.glob は Vite の外（node の試験）では呼べないので、使う所で呼ぶ
const catalogs = () => import.meta.glob<Record<string, number>>("./maps/*/catalog.json", { eager: true, import: "default" });
const eraNotes = () => import.meta.glob<{ date?: string; note?: string }>("./maps/*/era.json", { eager: true, import: "default" });
export const years = () => Object.keys(catalogs()).map(path => path.split("/")[2]).sort();
// 年の無いルートと、年を持たなかった頃の保存は 2026 のもの
export const LEGACY_YEAR = "2026";
export const latestYear = () => years().at(-1)!;
export const validYear = (year: string) => years().includes(year);
const eraNote = (year: string) => eraNotes()[`./maps/${year}/era.json`];
export const yearLabel = (year: string) => year + "年版" + (eraNote(year)?.note ? "（" + eraNote(year)!.note + "）" : "");
export const yearDate = (year: string) => eraNote(year)?.date ?? year + "年1月1日";

interface Properties { id: string; name: string; yomi: string; c: number; of?: string; now?: string }
interface MapFile extends Topology<{ pieces: { type: "GeometryCollection"; geometries: (TopoPolygon<Properties> | MultiPolygon<Properties>)[] }; context: GeometryCollection }> {
  groups: { name: string; yomi: string; ids: string[] }[];
  view: Point; merc: [number, number, number]; insets: { label: string; box: [number, number, number, number] }[];
}
export const counts = (year: string): Record<string, number> => catalogs()[`./maps/${year}/catalog.json`];
export const validMap = (year: string, id: string) => validYear(year) && Object.hasOwn(counts(year), id);
export const regionId = (code: string) => "region-" + (1 + REGIONS.findIndex(r => r.prefCodes.includes(code)));
export function mapName(id: string) {
  if (id === "japan") return "全国";
  if (id.startsWith("pref-")) return PREFECTURES.find(p => p.code === id.slice(5))!.name;
  const name = REGIONS[Number(id.slice(7)) - 1].name;
  return name === "北海道" ? name : name + "地方";
}

export async function loadMap(year: string, id: string, signal: AbortSignal) {
  const urls = import.meta.glob<string>("./maps/*/*.json", { query: "?url", import: "default", eager: true });
  const res = await fetch(urls[`./maps/${year}/${id}.json`], { signal });
  if (!res.ok) throw Error("map");
  const topo: MapFile = await res.json();
  signal.throwIfAborted();
  return { year, id, ...decodeMap(topo,id) };
}

export function decodeMap(topo: MapFile, id: string) {
  const path = geoPath().digits(2);
  const collection = topo.objects.pieces;
  const pieces = feature(topo, collection).features.map(f => {
    const g = f.geometry;
    if (g.type !== "Polygon" && g.type !== "MultiPolygon") throw Error("geometry");
    const polygons = (g.type === "Polygon" ? [g.coordinates] : g.coordinates) as Polygon[];
    const { thumbnail, ...metrics } = shape(polygons);
    const inset = topo.insets.find(({ box: [x,y,w,h] }) => {
      const [cx,cy] = metrics.center;
      return cx >= x && cy >= y && cx <= x+w && cy <= y+h;
    });
    return { ...f.properties, ...metrics, islandGroup: insetOrder(inset?.label), polygons, d: path(g)!, thumb: path({ type: "MultiPolygon", coordinates: thumbnail })! };
  });
  return { pieces, groups: topo.groups, view: topo.view, merc: topo.merc, insets: topo.insets,
    plate: path(merge(topo, collection.geometries))!, slots: path(mesh(topo, collection, (a,b) => a !== b)) ?? "",
    context: path(feature(topo, topo.objects.context)) ?? "",
    neighbors: id === "japan" ? neighbors(collection.geometries) : [] };
}
export type MapData = Awaited<ReturnType<typeof loadMap>>;
export type Piece = MapData["pieces"][number];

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
