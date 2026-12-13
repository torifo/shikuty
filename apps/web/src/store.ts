import { cleanLoose, levels, type Level, type Point } from "./rules.ts";
import { MAP_YEAR } from "./maps.ts";
import { PREFECTURES } from "./prefectures.ts";
import { REGIONS } from "./regions.ts";

export interface Progress { order: string[]; placed: string[]; loose: Record<string, Point>; seconds: number; hints: number }
interface Settings { map: string; level: Level; kana: boolean; introduced: boolean }
const fallback = new Map<string, string>();
const prefix = "shikuty:" + MAP_YEAR + ":";
function read(key: string): unknown {
  try {
    const value = fallback.get(key) ?? localStorage.getItem(prefix + key);
    return value ? JSON.parse(value) : null;
  } catch { return null; }
}
function write(key: string, value: unknown) {
  const json = JSON.stringify(value);
  fallback.set(key, json);
  try {
    if (value === null) localStorage.removeItem(prefix + key);
    else localStorage.setItem(prefix + key, json);
    fallback.delete(key);
  } catch { /* Storage can be unavailable even after a successful read. */ }
}
export function settings(): Settings {
  const s = read("settings") as Partial<Settings> | null;
  return { map: typeof s?.map === "string" ? s.map : "japan", level: levels.includes(s?.level as Level) ? s!.level! : "normal",
    kana: s?.kana === true, introduced: s?.introduced === true };
}
export function configure(change: Partial<Settings>) { write("settings", { ...settings(), ...change }); }
const integer = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
export function progress(map: string, level: Level, ids?: string[], view?: Point): Progress | null {
  const p = read(`game:${map}:${level}`) as Progress | null;
  if (!p || !Array.isArray(p.order) || !Array.isArray(p.placed)
    || !Number.isFinite(p.seconds) || p.seconds < 0 || !integer(p.hints)) return null;
  const order = new Set(p.order);
  if (!p.order.length || order.size !== p.order.length || !p.order.every(id => typeof id === "string")
    || new Set(p.placed).size !== p.placed.length || !p.placed.every(id => order.has(id))
    || p.placed.length >= order.size || (ids && (ids.length !== order.size || !ids.every(id => order.has(id))))) return null;
  const loose = cleanLoose(p.loose, order, p.placed, view);
  if (!p.placed.length && !Object.keys(loose).length) { save(map, level, null); return null; }
  return { order: p.order, placed: p.placed, loose, seconds: p.seconds, hints: p.hints };
}
export function save(map: string, level: Level, p: Progress | null) {
  write(`game:${map}:${level}`, p && (p.placed.length || Object.keys(p.loose).length) ? p : null);
}
export function best(map: string, level: Level): number | null {
  const time = read(`best:${map}:${level}`);
  return integer(time) ? time as number : null;
}
export function finish(map: string, level: Level, seconds: number) {
  const record = best(map, level);
  const improved = record === null || seconds < record;
  if (improved) write(`best:${map}:${level}`, seconds);
  save(map, level, null);
  return improved;
}
export function cleared(map: string) {
  return levels.reduce((highest, level, i) => best(map, level) === null ? highest : i + 1, 0);
}
// 都道府県は地図をどれかの難易度で完成した数。地方は県を全部制覇したか、地方の地図を完成したもの
export function conquest() {
  const done = new Set(PREFECTURES.filter(p => cleared("pref-" + p.code)).map(p => p.code));
  const regions = REGIONS.map((r, i) => {
    const count = r.prefCodes.filter(code => done.has(code)).length;
    const conquered = count === r.prefCodes.length || cleared("region-" + (i + 1)) > 0;
    return { name: r.name, count: conquered ? r.prefCodes.length : count, total: r.prefCodes.length, conquered };
  });
  return { prefectures: done.size, regions };
}
