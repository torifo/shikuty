// 「時代を追う」の計算。年は小数（1950年10月1日 = 1950.75）で持つ
import type { Point } from "./rules.ts";

// 市町村の数（総務省「市町村数の変遷と明治・昭和の大合併の特徴」。東京の区は入らない）。1950年は国土数値情報の地図から数えた。間の年は直線でつなぐ
const COUNTS: Point[] = [[1922,12315],[1945.8,10520],[1947.6,10505],[1950.8,10480],[1953.8,9868],[1956.3,4668],[1956.7,3975],[1961.5,3472],
  [1962.8,3453],[1965.3,3392],[1975.3,3257],[1985.3,3253],[1995.3,3234],[1999.3,3229],[2002.3,3218],[2004.4,3100],[2005.3,2395],[2006.2,1821],[2010.3,1727],[2014.3,1718]];
function along(points: Point[], x: number) {
  const i = points.findIndex(([px]) => px >= x);
  if (i < 0) return points.at(-1)![1];
  if (!i) return points[0][1];
  const [x0,y0] = points[i-1], [x1,y1] = points[i];
  return y0 + (y1-y0) * (x-x0) / (x1-x0);
}
export const countAt = (year: number) => along(COUNTS, year);

// 2 つの地図の間で、境目がどこまで消えたか（0〜1）。市町村が減った分だけ進める
export function share(from: number, to: number, year: number) {
  if (year <= from) return 0;
  if (year >= to) return 1;
  const a = countAt(from), b = countAt(to);
  return a === b ? (year-from) / (to-from) : (a-countAt(year)) / (a-b);
}
// share の逆。境目を消す年を決めるのに使う
export function yearAtShare(from: number, to: number, value: number) {
  let low = from, high = to;
  for (let i = 0; i < 24; i++) {
    const middle = (low+high) / 2;
    if (share(from,to,middle) < value) low = middle; else high = middle;
  }
  return (low+high) / 2;
}

// 再生：何も起きない年は速く、減る割合の大きい年はゆっくり進む（割合で見るので、平成の大合併も昭和に負けずゆっくりになる）
const perYear = .045, perHalving = 5;
export function advance(year: number, seconds: number, end: number) {
  const step = .05;
  while (seconds > 0 && year < end) {
    const cost = step*perYear + Math.abs(Math.log2(countAt(year+step)/countAt(year)))*perHalving;
    if (cost > seconds) return Math.min(end, year + step*seconds/cost);
    seconds -= cost; year += step;
  }
  return Math.min(end,year);
}
