import { mapName, openMap } from "./maps.ts";
import { mapView } from "./map-view.ts";
import { configure, settings } from "./store.ts";
import { arrange } from "./rules.ts";
import { icon } from "./icons.ts";

export function mount(root: HTMLElement, {id}: {id: string}) {
  const controller = new AbortController(), {signal} = controller;
  let {kana,level} = settings();
  root.innerHTML = `<main class="look"><header class="bar"><a class="back" href="#/" aria-label="ホームへ">${icon("back")}</a><h1>${mapName(id)}</h1>
    <a class="button primary" href="#/play/${id}/${level}">ピースを置く</a></header><div class="map-host"></div></main>`;
  const host = root.querySelector<HTMLElement>(".map-host")!;
  openMap(host,id,signal,data => {
    const view = mapView(host,data,"look",false,signal);
    view.canvas.setAttribute("aria-label",mapName(id)+"の完成した地図。左右の矢印で地名を選択、プラスとマイナスで拡大・縮小、0で全体表示");
    host.insertAdjacentHTML("beforeend",'<div class="map-tools"><button class="kana">かな</button></div><div class="place-info" aria-live="polite" hidden><strong></strong><span></span></div>');
    const button = host.querySelector<HTMLButtonElement>(".kana")!, info = host.querySelector<HTMLElement>(".place-info")!;
    function update() { view.setKana(kana); button.setAttribute("aria-pressed",String(kana)); }
    button.addEventListener("click",() => { kana = !kana; configure({kana}); update(); },{signal});
    let active: string | null = null;
    const order = arrange(data.pieces, "easy");
    function highlight(key: string | null) {
      if (key === active) return;
      if (active) view.nodes.get(active)?.classList.remove("raised");
      active = key; info.hidden = !key;
      if (!key) return;
      const node = view.nodes.get(key)!, p = data.pieces.find(p => p.id === key)!;
      node.parentElement!.append(node); node.classList.add("raised");
      info.querySelector("strong")!.textContent = [p.city,p.name].filter(Boolean).join(" ");
      info.querySelector("span")!.textContent = p.yomi;
    }
    const pick = (e: Event) => highlight((e.target as Element).closest(".piece")?.getAttribute("data-id") ?? null);
    view.canvas.addEventListener("keydown", e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        const step = e.key === "ArrowRight" ? 1 : -1;
        const index = active ? order.indexOf(active) + step : step > 0 ? 0 : order.length - 1;
        const key = order[(index + order.length) % order.length];
        highlight(key);
        view.reveal(data.pieces.find(p => p.id === key)!.center);
      } else if (["+", "=", "-", "0"].includes(e.key)) {
        e.preventDefault();
        view.magnify(e.key === "0" ? 0 : e.key === "-" ? 1/1.6 : 1.6);
      }
    },{signal});
    view.canvas.addEventListener("pointermove",e => { if (e.pointerType === "mouse" && !e.buttons) pick(e); },{signal});
    view.canvas.addEventListener("pointerleave",e => { if (e.pointerType === "mouse") highlight(null); },{signal});
    view.canvas.addEventListener("click",pick,{signal}); update();
  });
  return () => controller.abort();
}
