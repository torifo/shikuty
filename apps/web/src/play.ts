import { loadMap, mapName, openMap, type MapData, type Piece } from "./maps.ts";
import { mapView } from "./map-view.ts";
import { best, cleared, configure, finish, progress, save, settings, type Progress } from "./store.ts";
import { arrange, contains, direction, formatTime, milliseconds, placement, type Level, type Point } from "./rules.ts";
import { icon } from "./icons.ts";
import { clock } from "./clock.ts";
import { tray } from "./tray.ts";

export function mount(root: HTMLElement, {id,level,restart}: {id:string; level:Level; restart:()=>void}) {
  const controller = new AbortController(), {signal} = controller;
  const name = mapName(id);
  configure({map:id,level});
  root.innerHTML = `<main class="play"><header class="bar"><a class="back" href="#/" aria-label="ホームへ">${icon("back")}</a>
    <h1>${name}</h1><span class="count"></span><span class="clock"></span><div class="progress"><i></i></div></header>
    <div class="board"><div class="map-host"></div><aside class="tray" aria-label="ピーストレイ"></aside></div></main>`;
  const host = root.querySelector<HTMLElement>(".map-host")!, side = root.querySelector<HTMLElement>(".tray")!;
  let persist = () => {};
  openMap(host,id,signal,ready);
  function ready(data: MapData) {
    const pieces = new Map(data.pieces.map(p => [p.id,p]));
    const state: Progress = progress(id,level,[...pieces.keys()]) ?? { order:arrange(data.pieces,level),placed:[],seconds:0,hints:0,mistakes:0 };
    const placed = new Set(state.placed), ordered = state.order.map(key => pieces.get(key)!);
    const view = mapView(host,data,"play",level !== "hard",signal);
    const time = clock(root.querySelector(".clock")!,state.seconds,signal);
    let {kana,introduced} = settings(), tutorial = !introduced && !placed.size;
    const messageDuration = milliseconds(getComputedStyle(host).getPropertyValue("--message-duration"));
    let done = false, selected: string | null = null, messageTimer = 0;
    const errors = new Map<string,number>();
    host.insertAdjacentHTML("beforeend",`<div class="map-tools"><button class="hint">${icon("hint")}ヒント</button><button class="kana">かな</button></div>
      <div class="messages" role="status" aria-live="polite"><p class="toast" hidden></p><p class="sr"></p><p class="tutorial" hidden>光っている場所へ運ぼう。タップでも置けます</p></div><i class="cross" hidden></i>`);
    const kanaButton = host.querySelector<HTMLButtonElement>(".kana")!, toast = host.querySelector<HTMLElement>(".toast")!,
      intro = host.querySelector<HTMLElement>(".tutorial")!, cross = host.querySelector<HTMLElement>(".cross")!;
    const ghost = document.createElementNS("http://www.w3.org/2000/svg","svg");
    ghost.classList.add("drag-ghost"); ghost.setAttribute("aria-hidden","true"); root.append(ghost);
    const ghostPath = document.createElementNS(ghost.namespaceURI,"path"); ghost.append(ghostPath);
    let ghostId = "";
    function moveGhost(p: Piece, client: Point | null) {
      ghost.classList.toggle("visible",!!client);
      if (!client) return;
      if (p.id !== ghostId) {
        ghostPath.setAttribute("class","piece-fill c"+p.c); ghostPath.setAttribute("d",p.d); ghostId = p.id;
      }
      ghostPath.setAttribute("transform",`translate(${client.join(" ")}) scale(${view.scale()}) translate(${-p.center[0]} ${-p.center[1]})`);
    }
    function count() {
      root.querySelector(".count")!.textContent = placed.size+" / "+pieces.size;
      root.querySelector<HTMLElement>(".progress i")!.style.width = 100*placed.size/pieces.size+"%";
    }
    function updateKana() { view.setKana(kana); kanaButton.setAttribute("aria-pressed",String(kana)); }
    for (const key of placed) view.show(pieces.get(key)!);
    count(); updateKana();
    let cursor: Point = [0,0];
    function mark(point: Point) {
      // Each arm of the cross extends 13px from its center.
      const clamp = (value: number, size: number) => {
        const edge = Math.min(13, size/2);
        return Math.min(size-edge, Math.max(edge, value));
      };
      cursor = [clamp(point[0],view.canvas.clientWidth), clamp(point[1],view.canvas.clientHeight)];
      cross.style.left = cursor[0]+"px"; cross.style.top = cursor[1]+"px"; cross.hidden = false;
    }
    const cursorObserver = new ResizeObserver(() => { if (!cross.hidden) mark(cursor); });
    cursorObserver.observe(view.canvas);
    signal.addEventListener("abort", () => cursorObserver.disconnect(), {once:true});
    const cards = tray(side,ordered,placed,id,level,{
      select(key,keyboard) {
        if (key !== selected) {
          if (tutorial && key) view.hint(pieces.get(key)!);
          else view.clearHint();
        }
        selected = key;
        if (keyboard && key) { view.canvas.focus(); mark([view.canvas.clientWidth/2,view.canvas.clientHeight/2]); }
      }, ghost:moveGhost,
      drop(p,client) {
        const r = view.canvas.getBoundingClientRect();
        const onMap = client[0]>=r.left && client[0]<r.right && client[1]>=r.top && client[1]<r.bottom;
        attempt(p,[client[0]-r.left,client[1]-r.top],"drag",onMap);
      }
    },signal);
    persist = () => {
      if (done) return;
      state.seconds = time.seconds(); state.placed = [...placed]; save(id,level,state);
    };
    function message(text: string) {
      clearTimeout(messageTimer); toast.textContent = text; toast.hidden = false;
      messageTimer = window.setTimeout(() => { toast.hidden = true; toast.textContent = ""; },messageDuration);
    }
    function hint(manual: boolean) {
      const key = selected ?? cards.first();
      if (!key || done) return;
      const selectionShowsHint = tutorial && key !== selected;
      cards.choose(key);
      if (!selectionShowsHint) view.hint(pieces.get(key)!);
      if (manual) { state.hints++; persist(); }
      if (!tutorial) message("光っている場所を見てみよう");
    }
    function attempt(p: Piece, point: Point, mode: "tap" | "drag", onMap = true) {
      if (done || placed.has(p.id)) return;
      const at = view.local(point), target = view.screen(p.center);
      const delta: Point = [target[0]-point[0],target[1]-point[1]];
      const result = placement(mode,level,delta,Math.min(p.width,p.height)*view.scale(),mode === "tap" && contains(p.polygons,at),onMap);
      if (result === "cancel") return;
      if (result === "wrong") {
        state.mistakes++; errors.set(p.id,(errors.get(p.id) ?? 0)+1); cards.wrong(p.id);
        if (level === "easy" && errors.get(p.id) === 2) hint(false);
        message(level === "easy" ? "もう少し"+direction(delta) : "ちがう場所みたい"); persist(); return;
      }
      view.clearHint(); if (tutorial) configure({introduced:true});
      tutorial = false; intro.hidden = true; toast.hidden = true;
      host.querySelector(".sr")!.textContent = p.name+"を置きました"; placed.add(p.id); view.show(p,at); view.labelLayout(); cards.remove(p.id); count();
      navigator.vibrate?.(12);
      if (placed.size === pieces.size) complete(); else persist();
    }
    view.canvas.addEventListener("click",e => {
      if (!selected) return;
      const r = view.canvas.getBoundingClientRect(); attempt(pieces.get(selected)!,[e.clientX-r.left,e.clientY-r.top],"tap");
    },{signal});
    view.canvas.addEventListener("blur",()=> { cross.hidden = true; },{signal});
    view.canvas.addEventListener("keydown",e => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.key === "Enter" && e.repeat)) return;
      if (e.key === "Escape") { cards.focus(); return; }
      if (["+","=","-","0"].includes(e.key)) { e.preventDefault(); view.magnify(e.key === "0" ? 0 : e.key === "-" ? 1/1.6 : 1.6); return; }
      if (!selected || done) return;
      const step = e.shiftKey ? 4 : 24;
      const moves: Record<string,Point> = {ArrowUp:[0,-step],ArrowDown:[0,step],ArrowLeft:[-step,0],ArrowRight:[step,0]};
      if (cross.hidden) mark([view.canvas.clientWidth/2,view.canvas.clientHeight/2]);
      if (moves[e.key]) { e.preventDefault(); const d = moves[e.key]; mark([cursor[0]+d[0],cursor[1]+d[1]]); }
      if (e.key === "Enter") { e.preventDefault(); attempt(pieces.get(selected)!,cursor,"tap"); }
    },{signal});
    kanaButton.addEventListener("click",()=> { kana = !kana; configure({kana}); updateKana(); },{signal});
    host.querySelector(".hint")!.addEventListener("click",()=>hint(true),{signal});
    document.addEventListener("visibilitychange",()=> { if (document.hidden) persist(); },{signal});
    window.addEventListener("pagehide",persist,{signal});
    signal.addEventListener("abort",()=> { clearTimeout(messageTimer); ghost.remove(); },{once:true});
    if (tutorial) { intro.hidden = false; hint(false); }
    function complete() {
      done = true; time.stop(); state.seconds = Math.floor(time.seconds());
      const improved = finish(id,level,state.seconds);
      view.magnify(0); cross.hidden = true; side.hidden = true;
      host.querySelector<HTMLButtonElement>(".hint")!.hidden = true;
      const board = root.querySelector<HTMLElement>(".board")!; board.classList.add("finished");
      board.insertAdjacentHTML("beforeend",`<section class="result"><button class="dismiss" aria-label="結果を閉じる">${icon("close")}</button>
        <div aria-live="polite" role="status"></div><a class="button primary next"></a><div class="result-sub"><button class="again">もう一度</button><a class="button" href="#/">ホームへ</a></div></section>`);
      const sheet = board.querySelector<HTMLElement>(".result")!;
      sheet.querySelector('[role="status"]')!.innerHTML = `<h2 tabindex="-1">${name}、完成！</h2><p class="result-time">${formatTime(state.seconds)}</p><p>ヒント ${state.hints} 回　まちがい ${state.mistakes} 回</p><p class="${improved ? "best-badge" : "stats"}">${improved ? "自己ベスト更新" : "自己ベスト "+formatTime(best(id,level)!)}</p>`;
      const link = sheet.querySelector<HTMLAnchorElement>(".next")!;
      if (id === "japan") {
        link.textContent = "都道府県"; link.href = "#/";
        link.addEventListener("click",()=>configure({map:"pref-01"}),{signal});
      } else if (id.startsWith("region-")) {
        const next = "region-"+(Number(id.slice(7))%8+1);
        link.innerHTML = `<small>次の地方</small>${mapName(next).replace(/地方$/, "")}`; link.href = "#/play/"+next+"/"+level;
      } else {
        const next = "pref-"+String(Number(id.slice(5))%47+1).padStart(2,"0");
        link.href = "#/play/"+next+"/"+level;
        link.innerHTML = `<small>次の都道府県</small>${mapName(next)}`;
        void loadMap("japan",signal).then(japan => {
          if (signal.aborted) return;
          const index = japan.pieces.findIndex(p => p.id === id.slice(5));
          const neighbor = japan.neighbors[index].map(i => "pref-"+japan.pieces[i].id).find(key => !cleared(key));
          if (neighbor) {
            link.href = "#/play/"+neighbor+"/"+level;
            link.innerHTML = `<small>となり</small>${mapName(neighbor)}`;
          }
        }).catch(()=> { /* Keep the next prefecture link if the neighbors cannot be loaded. */ });
      }
      sheet.querySelector("h2")!.focus({preventScroll:true});
      sheet.querySelector(".again")!.addEventListener("click",restart,{signal});
      sheet.querySelector(".dismiss")!.addEventListener("click",()=> { sheet.remove(); view.canvas.focus(); },{signal});
    }
  }
  return () => { persist(); controller.abort(); };
}
