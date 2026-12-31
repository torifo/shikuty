import { isWards, prefOf, type MapData } from "./maps.ts";
import { placeOf } from "./relief.ts";

// 国道の線（data-pipeline/scripts/build_roads.py）。今の道なので 2026 年の地図にだけ出し、政令市の区には県の線を拡大して使う（粗くなる札幌市だけ自分の線を持つ）。全国は線が潰れるのでデータが無い
export async function showRoads(data: MapData, ground: SVGGElement, signal: AbortSignal) {
  const urls = import.meta.glob<string>("./maps/2026/road/*.json", { query: "?url", import: "default", eager: true });
  const id = isWards(data.id) && !urls[`./maps/2026/road/${data.id}.json`] ? prefOf(data.id) : data.id, url = data.year === "2026" && urls[`./maps/2026/road/${id}.json`];
  if (!url) return;
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return;
    const d: string = await res.json();
    const { x, y, scale } = id === data.id ? { x:0, y:0, scale:1 } : placeOf(id,data);
    ground.innerHTML = `<g transform="translate(${x} ${y}) scale(${scale})"><path class="road-edge" d="${d}"/><path class="road" d="${d}"/></g>`;
  } catch { /* 読み込めなければ国道の無い地図のまま */ }
}
