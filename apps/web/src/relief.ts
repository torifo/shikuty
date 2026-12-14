import type { MapData } from "./maps.ts";

const urls = import.meta.glob<string>("./maps/*/relief/*/*.webp", { query: "?url", import: "default", eager: true });

// 出典はホームのいちばん下に出す（地図の上に置くと地名と重なる）
export const hasRelief = (year: string) => Object.keys(urls).some(path => path.startsWith(`./maps/${year}/relief/`));

// 標高の絵があるときだけ、ピースの塗りをその絵に差し替える。絵は地図の座標（view）にそろえた pattern で、
// ピース・置きっぱなし・ゴースト・トレイの形のどこでも、そのピースの場所の絵が出る。読み込み前・失敗時は今の色のまま。
export function showRelief(data: MapData, signal: AbortSignal) {
  const tiles = Object.entries(urls).filter(([path]) => path.startsWith(`./maps/${data.year}/relief/${data.id}/`));
  if (!tiles.length) return;
  Promise.all(tiles.map(async ([path,url]) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    const [x,y,w,h] = path.split("/").pop()!.slice(0,-5).split("_").map(Number);
    return `<image href="${url}" x="${x}" y="${y}" width="${w}" height="${h}"/>`;
  })).then(images => {
    if (signal.aborted) return;
    const [w, h] = data.view, name = `relief-${data.year}-${data.id}`;
    const defs = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    defs.setAttribute("class", "relief-defs");
    defs.setAttribute("aria-hidden", "true");
    defs.innerHTML = `<pattern id="${name}" patternUnits="userSpaceOnUse" width="${w}" height="${h}">${images.join("")}</pattern>`;
    document.body.append(defs);
    document.documentElement.style.setProperty("--relief", `url(#${name})`);
    document.documentElement.dataset.relief = "";
    signal.addEventListener("abort", () => {
      defs.remove();
      document.documentElement.style.removeProperty("--relief");
      delete document.documentElement.dataset.relief;
    }, { once: true });
  }, () => { /* 読み込めなければ色のまま */ });
}
