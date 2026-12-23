import { mapName } from "./maps.ts";

// 県コード → [天気予報の地域, [細かい地域, 市区町村コードの下 3 桁][]][]（data-pipeline/scripts/build_areas.mjs）
export type Areas = Record<string,[string,[string,string[]][]][]>;
export interface AreaSet { name: string; groups: { key: string; label: string; ids: Set<string> }[] }
export const areas = () => Object.values(import.meta.glob<Areas>("./maps/areas.json", { eager:true, import:"default" }))[0];

// 都道府県の地図で、解放した分け方ごとの絞り込みを作る。昔の町村は今の市区町村（to）で分け、今は別の県の町村はその県の名前にまとめる
export function areaSets(all: Areas, map: string, pieces: { id: string; to?: string }[], open: { forecast: boolean; local: boolean }): AreaSet[] {
  const pref = map === "region-1" ? "01" : map.startsWith("pref-") ? map.slice(5) : "", list = all[pref];
  if (!list) return [];
  const code = (p: { id: string; to?: string }) => p.to ?? p.id;
  const moved = [...new Set(pieces.map(p => code(p).slice(0,2)).filter(other => other !== pref))].sort();
  const set = (name: string, cells: [string,string[]][]): AreaSet => ({ name, groups: [
    ...cells.map(([label,codes]) => ({ label, has: (c: string) => c.slice(0,2) === pref && codes.includes(c.slice(2)) })),
    ...moved.map(other => ({ label: mapName("pref-"+other), has: (c: string) => c.slice(0,2) === other }))
  ].map(({label,has}) => ({ key: name+"/"+label, label, ids: new Set(pieces.filter(p => has(code(p))).map(p => p.id)) })).filter(g => g.ids.size) });
  return [
    ...(open.forecast ? [set("天気予報の地域",list.map(([name,cells]) => [name,cells.flatMap(([,codes]) => codes)]))] : []),
    ...(open.local ? [set("細かい地域",list.flatMap(([,cells]) => cells))] : [])
  ].filter(s => s.groups.length - moved.length > 1); // 大阪府と香川県の天気予報の地域は 1 つしかない
}
