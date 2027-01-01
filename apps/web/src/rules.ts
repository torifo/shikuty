import { polygonArea, polygonCentroid, polygonContains } from "d3";

export type Level = "easy" | "normal" | "hard";
export type Point = [number, number];
export type Polygon = Point[][];
export const levels: Level[] = ["easy", "normal", "hard"];

export function contains(polygons: Polygon[], point: Point) {
  return polygons.some(([shell, ...holes]) => polygonContains(shell, point)
    && !holes.some(hole => polygonContains(hole, point)));
}

export function shape(polygons: Polygon[]) {
  const ranked = polygons.map(polygon => ({
    polygon, area: Math.abs(polygonArea(polygon[0])) - polygon.slice(1).reduce((sum, ring) => sum + Math.abs(polygonArea(ring)), 0)
  })).sort((a, b) => b.area - a.area);
  const { polygon, area } = ranked[0];
  const ring = polygon[0];
  const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
  const left = Math.min(...xs), top = Math.min(...ys);
  const width = Math.max(...xs) - left, height = Math.max(...ys) - top;
  function widestAt(y: number) {
    const cuts: number[] = [];
    for (const boundary of polygon) {
      boundary.forEach(([x1, y1], j) => {
        const [x2, y2] = boundary[(j + 1) % boundary.length];
        if ((y1 > y) !== (y2 > y)) cuts.push(x1 + (x2 - x1) * (y - y1) / (y2 - y1));
      });
    }
    cuts.sort((a, b) => a - b);
    let span = 0, x = 0;
    for (let j = 1; j < cuts.length; j += 2) {
      if (cuts[j] - cuts[j - 1] > span) {
        span = cuts[j] - cuts[j - 1];
        x = (cuts[j] + cuts[j - 1]) / 2;
      }
    }
    return { span, point: [x, y] as Point };
  }
  let center = polygonCentroid(ring);
  if (!contains([polygon], center)) {
    let widest = 0;
    center = ring[0];
    for (let i = 1; i < 32; i++) {
      const { span, point } = widestAt(top + height * i / 32);
      if (span > widest) { widest = span; center = point; }
    }
  }
  const labelPoints = [center];
  for (const fraction of [.5, .3, .7, .1, .9]) {
    const { span, point } = widestAt(top + height * fraction);
    if (span > 0) labelPoints.push(point);
  }
  return { center, labelPoints, width, height, left, top, area: ranked.reduce((sum,p) => sum+p.area, 0), thumbnail: ranked.filter(p => p.area >= area * .08).map(p => p.polygon) };
}

export function arrange(pieces: { id: string; yomi: string; center: Point }[], level: Level) {
  const list = [...pieces];
  if (level === "easy") list.sort((a, b) => a.center[1] - b.center[1]);
  if (level === "normal") {
    const collator = new Intl.Collator("ja");
    list.sort((a, b) => collator.compare(a.yomi, b.yomi));
  }
  if (level === "hard") for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list.map(p => p.id);
}

// 場所当てクイズの出題。重ならないように count 個までを選び、並びもばらばらにする
export function sample<T>(items: readonly T[], count: number, random = Math.random): T[] {
  const rest = [...items], picked: T[] = [];
  while (rest.length && picked.length < count) picked.push(...rest.splice(Math.floor(random() * rest.length), 1));
  return picked;
}

// 抜いたピースのとなり。後ろに残っていれば後ろ、無ければ前。around（1枚ずつ）は後ろの端から先頭へ回る
export function neighbor(order: readonly string[], id: string, left: ReadonlySet<string>, around = false) {
  const i = order.indexOf(id), before = order.slice(0, Math.max(i, 0));
  return [...order.slice(i + 1), ...(around ? before : before.reverse())].find(key => key !== id && left.has(key));
}

// NORMAL のヒント：正解（i）ととなり。となりが少ない（離島など）ときは、近い順に足して min 個にする。返すのはピースの番号
export function nearArea(centers: readonly Point[], near: readonly number[][], i: number, min = 4) {
  const area = new Set([i, ...(near[i] ?? [])]);
  for (const j of byDistance(centers, centers[i])) { if (area.size >= min) break; area.add(j); }
  return [...area];
}
// HARD のヒント：「ここではない」所。正解のとなりの 1 つを中心に、正解を除いた遠い側の半分（全体の半分の数）。中心が正解だと答えが分かるため、となりをずらして選ぶ
export function farArea(centers: readonly Point[], near: readonly number[][], i: number, random = Math.random) {
  const pool = near[i]?.length ? near[i] : [i], rest = byDistance(centers, centers[pool[Math.floor(random() * pool.length)]]).filter(j => j !== i);
  return rest.slice(rest.length - Math.floor(centers.length / 2));
}
const byDistance = (centers: readonly Point[], [x, y]: Point) =>
  centers.map((_, j) => j).sort((a, b) => Math.hypot(centers[a][0] - x, centers[a][1] - y) - Math.hypot(centers[b][0] - x, centers[b][1] - y));

export function placement(mode: "drag" | "tap", level: Level, delta: Point, shortSide: number, inside: boolean, onMap: boolean) {
  if (!onMap) return "cancel";
  const distance = Math.hypot(...delta);
  // くの字の形は中心がふちぎりぎりになるので、大きいピースでも中心のすぐ近くは正解にする
  if (mode === "tap") return inside || distance <= (shortSide < 24 ? 16 : 8) ? "correct" : "loose";
  const [minimum, cap, fraction, large] = {
    easy: [16, 36, .6, .25], normal: [12, 24, .45, .18], hard: [9, 14, .3, .1]
  }[level];
  const correct = distance <= Math.max(minimum, Math.min(cap, shortSide * fraction), shortSide * large);
  return correct ? "correct" : "loose";
}

// 地図の枠を画面に収める。正しい場所（points）が下のボタン（boxes：左・上・右・下）に隠れて押せなくならないよう、
// 隠れるときだけ、まん中からの変化がいちばん少ない収め方へずらすか小さくする。どうしても隠れるときは、隠れる数の少ないほうにする
export function clearFit(points: readonly Point[], [fx,fy,fw,fh]: readonly number[], [width,height]: Point, margin: number, boxes: readonly (readonly number[])[]) {
  const most = Math.min(width/fw,height/fh)*margin, edge = 12, clear = 6;
  const plans = [];
  for (let step = 0; step <= 10; step++) for (let up = 0; up <= 1; up += .125) for (let side = -1; side <= 1; side += .25) {
    const shrink = step*.03, fit = most*(1-shrink), x = (width-fit*fw)/2, y = (height-fit*fh)/2, dx = side*Math.max(0,x-edge), dy = up*Math.max(0,y-edge);
    plans.push({ fit, ox:x+dx-fx*fit, oy:y-dy-fy*fit, cost:shrink*1.5+Math.abs(dx)/width+dy/height/2 });
    if (!step && !up && side === 0) plans.unshift(plans.pop()!); // まん中
  }
  const hidden = ({fit,ox,oy}: { fit: number; ox: number; oy: number }) => points.filter(([a,b]) => {
    const px = ox+a*fit, py = oy+b*fit;
    return boxes.some(([l,t,r,d]) => px > l-clear && px < r+clear && py > t-clear && py < d+clear);
  }).length;
  let best = plans[0], fewest = hidden(best);
  if (fewest) for (const plan of plans.sort((a,b) => a.cost-b.cost)) {
    const n = hidden(plan);
    if (n < fewest) { best = plan; fewest = n; }
    if (!n) break;
  }
  return { fit:best.fit, ox:best.ox, oy:best.oy };
}

// 保存された置きっぱなしのピースのうち、持ち主が分かり、有限で、地図の近くにあるものだけ残す（残りはトレイへ戻る）
export function cleanLoose(raw: unknown, order: ReadonlySet<string>, placed: readonly string[], [width, height]: Point = [Infinity, Infinity]) {
  const loose: Record<string, Point> = {};
  if (!raw || typeof raw !== "object") return loose;
  for (const [id, p] of Object.entries(raw)) {
    if (order.has(id) && !placed.includes(id) && Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)
      && p[0] > -3 * width && p[0] < 4 * width && p[1] > -3 * height && p[1] < 4 * height) loose[id] = [p[0], p[1]];
  }
  return loose;
}

// 動かした塊（moving）のピースと、塊の外にある隣の置きっぱなしのピースが正しい並びに近ければ、ぴったりそろえるずれを返す
export function stickGap(moving: readonly string[], loose: Readonly<Record<string, Point>>, center: (id: string) => Point,
  near: (id: string) => readonly string[], close: (gap: Point, other: string) => boolean) {
  let best: { gap: Point; other: string } | null = null;
  for (const m of moving) for (const other of near(m)) {
    if (!(other in loose) || moving.includes(other)) continue;
    const [cm,co] = [center(m),center(other)];
    const gap: Point = [loose[other][0]-(loose[m][0]+co[0]-cm[0]), loose[other][1]-(loose[m][1]+co[1]-cm[1])];
    if (close(gap,other) && (!best || Math.hypot(...gap) < Math.hypot(...best.gap))) best = { gap, other };
  }
  return best;
}

// 記録のくっついた塊のうち、置きっぱなしのピースだけで 2 枚以上、ほかの塊と重ならないものを残す
export function cleanGroups(raw: unknown, loose: Readonly<Record<string, Point>>) {
  const seen = new Set<string>(), groups: string[][] = [];
  for (const g of Array.isArray(raw) ? raw : []) {
    const ids = Array.isArray(g) ? [...new Set(g)].filter((id): id is string => typeof id === "string" && id in loose && !seen.has(id)) : [];
    if (ids.length < 2) continue;
    for (const id of ids) seen.add(id);
    groups.push(ids);
  }
  return groups;
}

export interface LabelBox { left: number; top: number; right: number; bottom: number }

// Each list contains alternative anchors for one label, in preference order.
export function chooseLabelBoxes<T extends LabelBox>(candidates: readonly (readonly T[])[]): T[] {
  const taken: T[] = [];
  for (const options of candidates) {
    const box = options.find(a => !taken.some(b =>
      a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top));
    if (box) taken.push(box);
  }
  return taken;
}

export function direction([dx, dy]: Point) {
  return ["東", "南東", "南", "南西", "西", "北西", "北", "北東"][(Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8];
}

export function formatTime(seconds: number) {
  const pad = (n: number) => String(n).padStart(2, "0");
  const mins = Math.floor(seconds / 60);
  return (mins >= 60 ? Math.floor(mins / 60) + ":" + pad(mins % 60) : String(mins)) + ":" + pad(seconds % 60);
}

// 送る文と絵で使う時間。「12:34」だけでは時刻に見える
export function spellTime(seconds: number) {
  const h = Math.floor(seconds/3600), m = Math.floor(seconds%3600/60);
  return `${h ? h+"時間" : ""}${h || m ? m+"分" : ""}${seconds%60}秒`;
}

// 結果を送る文。市は「昔いくつだったか」、ほかは「何ピースを組んだか」。year は今の地図なら空
export function shareText({city,name,year,count,seconds}: { city: boolean; name: string; year: string; count: number; seconds: number }) {
  const time = spellTime(seconds);
  return city ? `いまの${name}は、${year}年に${count}の市町村でした\n昔の町や村のピースで組みました（${time}）\n\nあなたの地元は、いくつでしたか`
    : `${year && year+"年の"}${name}を、${count}ピースで組みました（${time}）`;
}

// 本番用の CSS は縮めるときに 2600ms を 2.6s に書き換える
export function milliseconds(time: string) {
  return parseFloat(time) * (/\dms\s*$/.test(time) ? 1 : 1000);
}

export function reading(text: string) {
  return text.normalize("NFKC").replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 96)).trim();
}
