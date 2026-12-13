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
  return { center, labelPoints, width, height, left, top, area, thumbnail: ranked.filter(p => p.area >= area * .08).map(p => p.polygon) };
}

// The inset boxes are packed for display, so their screen Y cannot order island groups.
const islandGroups = ["大島・神津島", "三宅島", "八丈島", "青ヶ島", "トカラ", "奄美", "小笠原", "沖縄県", "沖縄本島", "大東", "宮古", "八重山"];
export function insetOrder(label?: string) {
  return label ? 1 + islandGroups.indexOf(label) : 0;
}

export function arrange(pieces: { id: string; yomi: string; center: Point; islandGroup?: number }[], level: Level) {
  const list = [...pieces];
  if (level === "easy") list.sort((a, b) => (a.islandGroup ?? 0) - (b.islandGroup ?? 0) || a.center[1] - b.center[1]);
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

export function placement(mode: "drag" | "tap", level: Level, delta: Point, shortSide: number, inside: boolean, onMap: boolean) {
  if (!onMap) return "cancel";
  const distance = Math.hypot(...delta);
  const [minimum, fraction] = { easy: [36, .25], normal: [24, .18], hard: [14, .10] }[level];
  const correct = mode === "tap" ? inside || distance <= 22 : distance <= Math.max(minimum, shortSide * fraction);
  return correct ? "correct" : "wrong";
}

export function direction([dx, dy]: Point) {
  return ["東", "南東", "南", "南西", "西", "北西", "北", "北東"][(Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8];
}

export function formatTime(seconds: number) {
  const pad = (n: number) => String(n).padStart(2, "0");
  const mins = Math.floor(seconds / 60);
  return (mins >= 60 ? Math.floor(mins / 60) + ":" + pad(mins % 60) : String(mins)) + ":" + pad(seconds % 60);
}

// 本番用の CSS は縮めるときに 2600ms を 2.6s に書き換える
export function milliseconds(time: string) {
  return parseFloat(time) * (/\dms\s*$/.test(time) ? 1 : 1000);
}

export function reading(text: string) {
  return text.normalize("NFKC").replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 96)).trim();
}
