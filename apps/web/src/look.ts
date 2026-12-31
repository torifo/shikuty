import { isCity, isWards, lookable, mapName, mapTitle, openMap, pieceName, prefOf, validMap, yearLabel, years } from "./maps.ts";
import { mapView } from "./map-view.ts";
import { configure, settings } from "./store.ts";
import { arrange } from "./rules.ts";
import { icon } from "./icons.ts";

// 昔と今を切り替えるとき、見ている場所（Web メルカトルの座標）と倍率を次の画面へ持ち越す
let carry: { x: number; y: number; k: number } | null = null;

export function mount(root: HTMLElement, {year,id,restart}: {year: string; id: string; restart: () => void}) {
  const controller = new AbortController(), {signal} = controller, from = carry;
  carry = null;
  let {kana,level} = settings();
  configure({year});
  root.innerHTML = `<main class="look${id === "japan" ? " nation" : ""}"><header class="bar"><a class="back" href="#/" aria-label="戻る">${icon("back")}</a><h1>${mapTitle(id)}</h1>
    ${validMap(year,id) ? `<a class="button primary" href="#/play/${year}/${id}/${level}">パズルで遊ぶ</a>` : ""}</header><div class="map-host"></div></main>`;
  const host = root.querySelector<HTMLElement>(".map-host")!;
  openMap(host,year,id,signal,data => {
    const view = mapView(host,data,"look",signal);
    if (from) {
      const [x0,y0,scale] = data.merc;
      view.focus(from.k,[(from.x-x0)*scale,(y0-from.y)*scale]);
    }
    const describe = (names: boolean) => view.canvas.setAttribute("aria-label",mapName(id)+"の完成した地図。"+(names ? "左右の矢印で地名を選択、" : "")+(id === "japan" ? "Enterでその県の地図へ、" : "")+"プラスとマイナスで拡大・縮小、0で全体表示");
    describe(true);
    const available = years().filter(y => lookable(y,id));
    host.insertAdjacentHTML("beforeend",`<div class="map-tools"><button class="kana">かな</button>${isCity(id) ? `<button class="boundary" aria-pressed="true">昔の境界</button>` : ""}${available.length > 1 ? `<div class="years" role="group" aria-label="年代">${available.map(y => `<button data-year="${y}" aria-pressed="${y === year}" aria-label="${yearLabel(y)}">${y}年</button>`).join("")}</div>` : ""}</div>${isCity(id) ? "" : `<a class="button time-link" href="#/time${id === "japan" ? "" : "/"+(isWards(id) ? prefOf(id) : id)}">${icon("play")}時代を追う</a>`}<div class="place-info" aria-live="polite" hidden><strong></strong><span></span></div>`);
    if (from && document.activeElement === root.querySelector("h1")) host.querySelector<HTMLElement>('[data-year][aria-pressed="true"]')?.focus({preventScroll:true});
    const button = host.querySelector<HTMLButtonElement>(".kana")!, info = host.querySelector<HTMLElement>(".place-info")!;
    function update() { view.setKana(kana); button.setAttribute("aria-pressed",String(kana)); }
    button.addEventListener("click",() => { kana = !kana; configure({kana}); update(); },{signal});
    host.querySelectorAll<HTMLButtonElement>("[data-year]").forEach(b => b.addEventListener("click",() => {
      if (b.dataset.year === year) return;
      const [vx,vy] = view.local([view.canvas.clientWidth/2,view.canvas.clientHeight/2]), [x0,y0,scale] = data.merc;
      carry = { x:x0+vx/scale, y:y0-vy/scale, k:view.zoom() };
      history.replaceState(history.state,"","#/look/"+b.dataset.year+"/"+id); restart(); // 戻る操作を年の数だけ増やさない
    },{signal}));
    let active: string | null = null, united = false;
    const boundary = host.querySelector<HTMLButtonElement>(".boundary");
    boundary?.addEventListener("click",() => {
      united = !united; highlight(null); view.unite(united);
      boundary.setAttribute("aria-pressed",String(!united)); describe(!united);
    },{signal});
    const order = arrange(data.pieces, "easy");
    function highlight(key: string | null) {
      if (key === active || (united && key)) return;
      if (active) view.nodes.get(active)?.classList.remove("raised");
      active = key; info.hidden = !key;
      if (!key) return;
      const node = view.nodes.get(key)!, p = data.pieces.find(p => p.id === key)!;
      node.parentElement!.append(node); node.classList.add("raised");
      info.querySelector("strong")!.textContent = pieceName(p);
      info.querySelector("span")!.textContent = [p.yomi !== p.name ? p.yomi : "", p.now ? "今の"+p.now : ""].filter(Boolean).join("　");
    }
    const pieceAt = (e: Event) => (e.target as Element).closest(".piece")?.getAttribute("data-id") ?? null;
    const pick = (e: Event) => highlight(pieceAt(e));
    // 全国の地図で県を押したら、その県の市区町村の地図へ移る。戻る矢印で全国に戻れるよう履歴に積む
    const openPref = (code: string) => { history.pushState({fromHome:true},"","#/look/"+year+"/pref-"+code); restart(); };
    view.canvas.addEventListener("keydown", e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        if (united) return;
        const step = e.key === "ArrowRight" ? 1 : -1;
        const index = active ? order.indexOf(active) + step : step > 0 ? 0 : order.length - 1;
        const key = order[(index + order.length) % order.length];
        highlight(key);
        view.reveal(data.pieces.find(p => p.id === key)!.center);
      } else if (e.key === "Enter" && id === "japan" && active) {
        openPref(active);
      } else if (["+", "=", "-", "0"].includes(e.key)) {
        e.preventDefault();
        view.magnify(e.key === "0" ? 0 : e.key === "-" ? 1/1.6 : 1.6);
      }
    },{signal});
    view.canvas.addEventListener("pointermove",e => { if (e.pointerType === "mouse" && !e.buttons) pick(e); },{signal});
    view.canvas.addEventListener("pointerleave",e => { if (e.pointerType === "mouse") highlight(null); },{signal});
    view.canvas.addEventListener("click",e => { const key = pieceAt(e); if (id === "japan" && key) openPref(key); else highlight(key); },{signal}); update();
  });
  return () => controller.abort();
}
