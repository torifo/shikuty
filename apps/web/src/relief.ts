import type { MapData } from "./maps.ts";

const urls = import.meta.glob<string>("./maps/*/relief/*.webp", { query: "?url", import: "default", eager: true });

// 標高の絵があるときだけ、ピースの塗りをその絵に差し替える。絵は地図の座標（view）にそろえた pattern で、
// ピース・置きっぱなし・ゴースト・トレイの形のどこでも、そのピースの場所の絵が出る。読み込み前・失敗時は今の色のまま。
export function showRelief(data: MapData, host: HTMLElement, signal: AbortSignal) {
  const url = urls[`./maps/${data.year}/relief/${data.id}.webp`];
  if (!url) return;
  const image = new Image();
  image.src = url;
  image.decode().then(() => {
    if (signal.aborted) return;
    const [w, h] = data.view, name = `relief-${data.year}-${data.id}`;
    const defs = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    defs.setAttribute("class", "relief-defs");
    defs.setAttribute("aria-hidden", "true");
    defs.innerHTML = `<pattern id="${name}" patternUnits="userSpaceOnUse" width="${w}" height="${h}"><image href="${url}" width="${w}" height="${h}"/></pattern>`;
    const credit = document.createElement("small");
    credit.className = "credit";
    credit.textContent = "標高：国土地理院の標高タイルを加工";
    host.append(credit);
    document.body.append(defs);
    document.documentElement.style.setProperty("--relief", `url(#${name})`);
    document.documentElement.dataset.relief = "";
    signal.addEventListener("abort", () => {
      defs.remove(); credit.remove();
      document.documentElement.style.removeProperty("--relief");
      delete document.documentElement.dataset.relief;
    }, { once: true });
  }, () => { /* 読み込めなければ色のまま */ });
}
