// 湖の形（data-pipeline/scripts/build_lakes.py）。今の市町村の区域は湖の水面まで含むので、これを重ねないと湖が陸になる
export interface Lake {
  km2: number;
  dam?: 1;         // ダム湖・人造湖。昔の年の地図には出さない
  holes?: number[]; // もともと湖の所が抜けている年の地図
  rings: number[][]; // Web メルカトル（m）。はじめの点と、そこからの差
}
let file: Promise<Lake[]> | undefined;
const ZOOM = 12; // 拡大したときに見える大きさの湖まで残す
async function load(): Promise<Lake[]> {
  const res = await fetch(Object.values(import.meta.glob<string>("./maps/lakes.json", { query: "?url", import: "default", eager: true }))[0]);
  if (!res.ok) throw Error("lakes");
  return res.json();
}
export const loadLakes = () => file ??= load().catch(e => { file = undefined; throw e; });
// 地図に見える湖を、地図の座標の輪で返す。zoom 倍まで拡大しても見えない小さな湖は省く
export function lakesOn(lakes: Lake[], year: string, [mx,my,k]: [number,number,number], [width,height]: [number,number], zoom = ZOOM) {
  return lakes.flatMap(({ km2,dam,holes,rings }) => {
    if (year !== "2026" && (dam || holes?.includes(Number(year))) || Math.sqrt(km2)*k*1250*zoom < 1) return [];
    const drawn = rings.map(ring => {
      const points: [number,number][] = [];
      for (let i = 0, x = 0, y = 0; i < ring.length; i += 2) {
        x += ring[i]; y += ring[i+1];
        points.push([(x-mx)*k,(my-y)*k]);
      }
      return points;
    });
    return drawn.some(points => points.some(([x,y]) => x > -width && x < width*2 && y > -height && y < height*2)) ? [drawn] : [];
  });
}
// 地図の座標に直した 1 本のパス。読み込めなければ湖の無い地図のまま遊べる
export async function lakePath(year: string, merc: [number,number,number], view: [number,number]) {
  try {
    // 地図はもう届いている。湖だけ遅いときは、待たずに湖無しで始める
    const lakes = await Promise.race([loadLakes(), new Promise<never>((_,late) => setTimeout(late,3000))]);
    return lakesOn(lakes,year,merc,view).flat().map(points => `M${points.map(p => p.map(n => n.toFixed(2)).join(" ")).join("L")}Z`).join("");
  } catch { return ""; }
}
