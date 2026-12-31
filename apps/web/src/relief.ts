import { isArea, isCity, isWards, prefOf, type MapData } from "./maps.ts";

const urls = import.meta.glob<string>("./maps/2026/relief/*/*.webp", { query: "?url", import: "default", eager: true });
const index = Object.values(import.meta.glob<Record<string,MapData["merc"]>>("./maps/2026/relief/index.json", { import: "default", eager: true }))[0];

// 2026 年の地図 id の座標を data の座標に直す位置と倍率
export function placeOf(id: string, data: MapData) {
  const [sx,sy,sk] = index![id], [mx,my,k] = data.merc;
  return { x:(sx-mx)*k, y:(my-sy)*k, scale:k/sk };
}

// 出典はホームのいちばん下に出す（地図の上に置くと地名と重なる）
export const hasRelief = !!index && Object.keys(urls).length > 0;

// 標高の絵があるときだけ、ピースの塗りをその絵に差し替える。絵は 2026 年の 1 組だけで、昔の年・「今の市」・政令市の区には、位置と倍率を合わせて使う（札幌市の区は、北海道の絵では粗いので自分の絵を持つ）。
// 読み込み前・失敗時は今の色のまま。
export function showRelief(data: MapData, ground: SVGGElement, signal: AbortSignal) {
  const id = isCity(data.id) || isWards(data.id) && !index?.[data.id] ? prefOf(data.id) : isArea(data.id) ? "region-"+data.id.slice(5) : data.id;
  if (!index?.[id]) return;
  const [w,h] = data.view;
  // 昔は県の中で今はよその県の所は、県の絵に無い。粗いが、全国の絵を下に敷いて埋める
  const tiles = (data.year === "2026" || id === "japan" ? [id] : ["japan",id]).flatMap(id => {
    const place = placeOf(id,data), {scale} = place;
    return Object.entries(urls).flatMap(([path,url]) => {
      if (!path.startsWith(`./maps/2026/relief/${id}/`)) return [];
      const [left,top,width,height] = path.split("/").pop()!.slice(0,-5).split("_").map(n => Number(n)*scale);
      const x = place.x+left, y = place.y+top;
      return x >= w || y >= h || x+width <= 0 || y+height <= 0 ? [] : [{url,x,y,width,height}];
    });
  });
  if (!tiles.length) return;
  Promise.all(tiles.map(async ({url,x,y,width,height}) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    return `<image href="${url}" x="${x}" y="${y}" width="${width}" height="${height}"/>`;
  })).then(images => {
    if (signal.aborted) return;
    const name = `relief-${data.year}-${data.id}`;
    const defs = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    defs.setAttribute("class", "relief-defs");
    defs.setAttribute("aria-hidden", "true");
    // 昔の陸で今は海の所が透けないよう、平地の色を敷く
    const rect = (fill: string) => `<rect width="${w}" height="${h}" fill="${fill}"`;
    // 地図には ground を 1 枚敷く。トレイ・置きっぱなし・ゴーストは、ピースの色をうっすら重ねた 5 枚の pattern で塗る
    defs.innerHTML = `<defs><g id="${name}-ground">${rect("#8fa97c")}/>${images.join("")}<path class="lake" d="${data.lakes}"/></g></defs>`
      + [0,1,2,3,4].map(i => `<pattern id="${name}-${i}" patternUnits="userSpaceOnUse" width="${w}" height="${h}"><use href="#${name}-ground"/>${rect(`var(--c${i})`)} opacity=".2"/></pattern>`).join("");
    ground.innerHTML = `<use href="#${name}-ground"/>`;
    document.body.append(defs);
    for (let i = 0; i < 5; i++) document.documentElement.style.setProperty("--relief"+i, `url(#${name}-${i})`);
    document.documentElement.dataset.relief = "";
    signal.addEventListener("abort", () => {
      defs.remove();
      delete document.documentElement.dataset.relief;
    }, { once: true });
  }, () => { /* 読み込めなければ色のまま */ });
}
