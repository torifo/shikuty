// 湖の形（data-pipeline/scripts/build_lakes.py）。今の市町村の区域は湖の水面まで含むので、これを重ねないと湖が陸になる
interface Lake {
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
// 地図の座標に直した 1 本のパス。小さすぎる湖は省く。読み込めなければ湖の無い地図のまま遊べる
export async function lakePath(year: string, [mx,my,k]: [number,number,number], [width,height]: [number,number]) {
  try {
    // 地図はもう届いている。湖だけ遅いときは、待たずに湖無しで始める
    const lakes = await Promise.race([loadLakes(), new Promise<never>((_,late) => setTimeout(late,3000))]), f = (n: number) => n.toFixed(2);
    let d = "";
    for (const { km2,dam,holes,rings } of lakes) {
      if (year !== "2026" && (dam || holes?.includes(Number(year))) || Math.sqrt(km2)*k*1250*ZOOM < 1) continue;
      let seen = false, part = "";
      for (const ring of rings) {
        let x = ring[0], y = ring[1];
        part += `M${f((x-mx)*k)} ${f((my-y)*k)}`;
        for (let i = 2; i < ring.length; i += 2) {
          x += ring[i]; y += ring[i+1];
          const vx = (x-mx)*k, vy = (my-y)*k;
          part += `L${f(vx)} ${f(vy)}`;
          seen ||= vx > -width && vx < width*2 && vy > -height && vy < height*2;
        }
        part += "Z";
      }
      if (seen) d += part;
    }
    return d;
  } catch { return ""; }
}
