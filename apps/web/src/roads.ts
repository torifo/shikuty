import type { MapData } from "./maps.ts";

// 国道の線（data-pipeline/scripts/build_roads.py）。今の道なので 2026 年の地図にだけ出す。全国は線が潰れるのでデータが無い
export async function showRoads(data: MapData, ground: SVGGElement, signal: AbortSignal) {
  const urls = import.meta.glob<string>("./maps/2026/road/*.json", { query: "?url", import: "default", eager: true });
  const url = data.year === "2026" && urls[`./maps/2026/road/${data.id}.json`];
  if (!url) return;
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return;
    const d: string = await res.json();
    ground.innerHTML = `<path class="road-edge" d="${d}"/><path class="road" d="${d}"/>`;
  } catch { /* 読み込めなければ国道の無い地図のまま */ }
}
