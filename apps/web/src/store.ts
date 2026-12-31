import { cleanGroups, cleanLoose, levels, type Level, type Point } from "./rules.ts";
import { LEGACY_YEAR } from "./maps.ts";
import { PREFECTURES } from "./prefectures.ts";
import { REGIONS } from "./regions.ts";

// limit は制限時間（秒）、extra は時間切れのあとも続けた印
export interface Progress { order: string[]; placed: string[]; loose: Record<string, Point>; seconds: number; hints: number; passes?: number; groups?: string[][]; limit?: number; extra?: true }
// limit は制限時間（分、0 はなし）。turn は「1枚ずつ」（ピースを 1 枚ずつ出す遊び方）
interface Settings { year: string; map: string; level: Level; kana: boolean; introduced: boolean; limit: number; turn: boolean }
export const LIMITS = [0, 5, 10, 20, 30];
const fallback = new Map<string, string>();
// 記録・途中の保存は年ごと（shikuty:<年>:…）。設定は年をまたいで共通で、年を持たなかった頃の 2026 の設定も読む
const SETTINGS = "shikuty:settings", LEGACY_SETTINGS = "shikuty:" + LEGACY_YEAR + ":settings";
function read(key: string): unknown {
  try {
    const value = fallback.get(key) ?? localStorage.getItem(key);
    return value ? JSON.parse(value) : null;
  } catch { return null; }
}
function write(key: string, value: unknown) {
  const json = JSON.stringify(value);
  fallback.set(key, json);
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, json);
    fallback.delete(key);
  } catch { /* Storage can be unavailable even after a successful read. */ }
}
const slot = (year: string, key: string) => "shikuty:" + year + ":" + key;
function savedSettings() {
  return (read(SETTINGS) ?? read(LEGACY_SETTINGS)) as Partial<Settings> | null;
}
export function savedLevel(s = savedSettings()): Level | null {
  return s?.level && levels.includes(s.level) ? s.level : null;
}
export function settings(): Settings {
  const s = savedSettings();
  return { year: typeof s?.year === "string" ? s.year : "",
    map: typeof s?.map === "string" ? s.map : "japan", level: savedLevel(s) ?? "normal",
    kana: s?.kana === true, introduced: s?.introduced === true, limit: LIMITS.includes(s?.limit as number) ? s!.limit! : 0, turn: s?.turn === true };
}
export function configure(change: Partial<Settings>) { write(SETTINGS, { ...settings(), ...change }); }
const integer = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
export function progress(year: string, map: string, level: Level, ids?: string[], view?: Point): Progress | null {
  const p = read(slot(year, `game:${map}:${level}`)) as Progress | null;
  if (!p || !Array.isArray(p.order) || !Array.isArray(p.placed)
    || !Number.isFinite(p.seconds) || p.seconds < 0 || !integer(p.hints)) return null;
  const order = new Set(p.order);
  if (!p.order.length || order.size !== p.order.length || !p.order.every(id => typeof id === "string")
    || new Set(p.placed).size !== p.placed.length || !p.placed.every(id => order.has(id))
    || p.placed.length >= order.size || (ids && (ids.length !== order.size || !ids.every(id => order.has(id))))) return null;
  const loose = cleanLoose(p.loose, order, p.placed, view);
  if (!p.placed.length && !Object.keys(loose).length) { save(year, map, level, null); return null; }
  return { order: p.order, placed: p.placed, loose, seconds: p.seconds, hints: p.hints, ...(integer(p.passes) && p.passes! > 0 && { passes: p.passes }),
    ...(cleanGroups(p.groups, loose).length && { groups: cleanGroups(p.groups, loose) }),
    ...(integer(p.limit) && p.limit! > 0 && { limit: p.limit }), ...(p.extra === true && { extra: true as const }) };
}
export function save(year: string, map: string, level: Level, p: Progress | null) {
  write(slot(year, `game:${map}:${level}`), p && (p.placed.length || Object.keys(p.loose).length) ? p : null);
}
// 保存されている途中の記録。別のタブが書き換えたかを見比べるのに使うので、画面を開いているだけで変わる経過時間は外す
export const saved = (year: string, map: string, level: Level) => JSON.stringify(read(slot(year, `game:${map}:${level}`)), (key, value) => key === "seconds" ? undefined : value);
export function best(year: string, map: string, level: Level): number | null {
  const time = read(slot(year, `best:${map}:${level}`));
  return integer(time) ? time as number : null;
}
export function finish(year: string, map: string, level: Level, seconds: number) {
  const record = best(year, map, level);
  const improved = record === null || seconds < record;
  if (improved) write(slot(year, `best:${map}:${level}`), seconds);
  save(year, map, level, null);
  return improved;
}
// 場所当てクイズの、いちばん多く正解した数。制覇には数えない
export function quizBest(year: string, map: string): number | null {
  const score = read(slot(year, "quiz:" + map));
  return integer(score) ? score as number : null;
}
export function quizDone(year: string, map: string, score: number) {
  const improved = score > (quizBest(year, map) ?? 0);
  if (improved) write(slot(year, "quiz:" + map), score);
  return improved;
}
// ホーム画面に置く案内は、1 度遊んだ人に 1 回だけ出す
export function played() {
  try { return Object.keys(localStorage).some(key => /^shikuty:\d{4}:(best|game):/.test(key)); } catch { return false; }
}
export const invited = () => read("shikuty:offered") === true;
export const invite = () => write("shikuty:offered", true);
export function cleared(year: string, map: string) {
  return levels.reduce((highest, level, i) => best(year, map, level) === null ? highest : i + 1, 0);
}
// 県の制覇。その県の地図か、その県が入る地方の地図を完成したら制覇（値は難易度 1〜3、まだなら 0）
export const mastered = (year: string, code: string) =>
  Math.max(cleared(year, "pref-" + code), cleared(year, "region-" + (1 + REGIONS.findIndex(r => r.prefCodes.includes(code)))));
// 都道府県は制覇した県の数。地方は、その中の県を全部制覇したもの
export function conquest(year: string) {
  const done = new Set(PREFECTURES.filter(p => mastered(year, p.code)).map(p => p.code));
  const regions = REGIONS.map((r, i) => {
    const count = r.prefCodes.filter(code => done.has(code)).length;
    const conquered = count === r.prefCodes.length;
    return { id: i + 1, name: r.name, count, total: r.prefCodes.length, conquered };
  });
  return { prefectures: done.size, regions };
}
// 絞り込みの解放。全国の地図の完成で天気予報の地域、どれか 1 つの年の47都道府県の制覇で細かい地域（left は残りの数）
export function unlocked(years: string[]) {
  const left = Math.min(...years.map(year => conquest(year).regions.reduce((n,r) => n + r.total - r.count, 0)));
  return { forecast: !left || years.some(year => cleared(year, "japan")), local: !left, left };
}
