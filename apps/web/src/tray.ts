import { mapName, type Piece } from "./maps.ts";
import { milliseconds, reading, type Level, type Point } from "./rules.ts";
import { REGIONS } from "./regions.ts";

const sideTray = "(min-width:768px), (orientation:landscape) and (max-height:500px)";
interface Actions {
  select(id: string | null, keyboard: boolean): void;
  ghost(p: Piece, client: Point | null): void;
  drop(p: Piece, client: Point): void;
}
export function tray(host: HTMLElement, pieces: Piece[], placed: Set<string>, map: string, level: Level, actions: Actions, signal: AbortSignal) {
  const multiCity = new Set(pieces.map(p => p.city).filter(Boolean)).size > 1;
  const byId = new Map(pieces.map(p => [p.id,p]));
  host.innerHTML = '<div class="filters"></div><div class="tray-scroll"><div class="cards" role="listbox" aria-label="ピース"></div><p class="empty" hidden>見つかりません。よみがなでも探せます</p></div>';
  const filters = host.querySelector<HTMLElement>(".filters")!, list = host.querySelector<HTMLElement>(".cards")!;
  let query = "", pref = "", selected: string | null = null, active = "";
  let search: HTMLInputElement | undefined, select: HTMLSelectElement | undefined;
  if (pieces.length > 60 && level !== "hard") {
    search = document.createElement("input"); search.type = "search"; search.placeholder = "名前・よみがなで探す";
    search.setAttribute("aria-label", "ピースを検索"); filters.append(search);
    search.addEventListener("input", () => { query = reading(search!.value); filter(); }, {signal});
  }
  if (map.startsWith("region-")) {
    select = document.createElement("select"); select.setAttribute("aria-label","都道府県で絞り込み");
    select.add(new Option("すべての都道府県",""));
    for (const code of REGIONS[Number(map.slice(7))-1].prefCodes) select.add(new Option(mapName("pref-"+code),code));
    filters.append(select);
    select.addEventListener("change", () => { pref = select!.value; filter(); }, {signal});
  }
  const buttons = new Map<string,HTMLButtonElement>();
  const keys = new Map<string,string>();
  for (const [i,p] of pieces.entries()) {
    if (placed.has(p.id)) continue;
    const button = document.createElement("button");
    button.className = "piece-card c"+p.c; button.dataset.id = p.id; button.setAttribute("role","option");
    const w = Math.max(p.width, .01), h = Math.max(p.height, .01);
    button.innerHTML = `<svg class="thumb" aria-hidden="true" viewBox="${p.left} ${p.top} ${w} ${h}"><path class="piece-fill" d="${p.thumb}"/></svg>`;
    const name = multiCity && p.city ? p.city+" "+p.name : p.name;
    if (level === "hard") button.setAttribute("aria-label","ピース "+(i+1));
    else for (const [cls, text] of [["card-name",name],["yomi",p.yomi]]) {
      const el = document.createElement("span"); el.className = cls;
      if (cls === "card-name" && multiCity && p.city) {
        const city = document.createElement("span"), ward = document.createElement("span");
        city.textContent = p.city; ward.textContent = p.name; el.append(city, " ", ward);
      } else el.textContent = text;
      button.append(el);
    }
    keys.set(p.id,reading(name+" "+p.yomi)); buttons.set(p.id,button); list.append(button);
  }
  const visible = () => [...buttons.keys()].filter(id => !placed.has(id) && !buttons.get(id)!.hidden);
  function sync() {
    const ids = visible();
    if (!ids.includes(active)) active = ids[0] ?? "";
    for (const [id,b] of buttons) {
      b.tabIndex = id === active ? 0 : -1; b.setAttribute("aria-selected",String(id === selected));
    }
    host.querySelector<HTMLElement>(".empty")!.hidden = !!ids.length;
  }
  function choose(id: string | null, keyboard = false) {
    selected = id; if (id) active = id;
    sync(); actions.select(id, keyboard);
  }
  function filter() {
    for (const [id,b] of buttons) b.hidden = !id.startsWith(pref) || !keys.get(id)!.includes(query);
    if (selected && buttons.get(selected)?.hidden) choose(null);
    else sync();
  }
  function focus() {
    const b = buttons.get(active);
    b?.focus({preventScroll:true}); b?.scrollIntoView({block:"nearest", inline:"nearest"});
  }
  const card = (target: EventTarget | null) => target instanceof Element ? target.closest<HTMLButtonElement>(".piece-card") : null;
  let suppress = false;
  list.addEventListener("click", e => {
    const id = card(e.target)?.dataset.id;
    if (!id || placed.has(id) || (suppress && e.detail !== 0)) return;
    choose(id === selected ? null : id, e.detail === 0);
  }, {signal});
  list.addEventListener("keydown", e => {
    const id = card(e.target)?.dataset.id;
    if (!id) return;
    if (e.key === "Enter") { e.preventDefault(); choose(id,true); return; }
    const cols = matchMedia(sideTray).matches ? getComputedStyle(list).gridTemplateColumns.split(" ").length : 1;
    const step: Record<string,number> = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-cols,ArrowDown:cols};
    const ids = visible(), next = ids[ids.indexOf(id)+step[e.key]];
    if (next) { e.preventDefault(); active = next; sync(); focus(); }
  }, {signal});
  let hold: { p: Piece; start: Point; pointer: number; previous: string | null; touch: boolean; dragging: boolean } | null = null;
  list.addEventListener("pointerdown", e => {
    const id = card(e.target)?.dataset.id;
    if (e.button !== 0 || !e.isPrimary || !id || placed.has(id)) return;
    suppress = false; hold = { previous:selected, p: byId.get(id)!, start:[e.clientX,e.clientY], pointer:e.pointerId, touch:e.pointerType === "touch", dragging:false };
  }, {signal});
  window.addEventListener("pointermove", e => {
    if (!hold || e.pointerId !== hold.pointer) return;
    if (!hold.dragging) {
      const dx = e.clientX-hold.start[0], dy = e.clientY-hold.start[1];
      const side = matchMedia(sideTray).matches;
      const toward = side ? -dx : -dy, along = Math.abs(side ? dy : dx);
      if (hold.touch && Math.max(along,-toward)>=8 && along >= toward) { hold = null; suppress = true; return; }
      if (hold.touch ? toward < 8 || toward < along : Math.hypot(dx,dy)<4) return;
      hold.dragging = true; suppress = true;
      buttons.get(hold.p.id)!.setPointerCapture(e.pointerId);
      choose(hold.p.id);
    }
    actions.ghost(hold.p, [e.clientX, e.clientY-(hold.touch ? 44 : 0)]);
  }, {signal});
  function release(e: PointerEvent) {
    if (!hold || e.pointerId !== hold.pointer) return;
    const {p,dragging,touch,previous} = hold; hold = null;
    if (dragging) {
      actions.ghost(p,null);
      if (e.type === "pointerup") actions.drop(p,[e.clientX,e.clientY-(touch?44:0)]);
      else choose(previous);
    }
  }
  window.addEventListener("pointerup",release,{signal}); window.addEventListener("pointercancel",release,{signal});
  const timers = new Set<number>();
  const removalDuration = milliseconds(getComputedStyle(host).getPropertyValue("--card-exit"));
  signal.addEventListener("abort", () => timers.forEach(clearTimeout), {once:true});
  filter();
  return { choose, first: () => visible()[0], focus,
    wrong(id: string) {
      const b = buttons.get(id)!; b.classList.remove("wrong"); void b.offsetWidth; b.classList.add("wrong");
    },
    remove(id: string) {
      const b = buttons.get(id)!; b.disabled = true; b.classList.remove("wrong"); b.classList.add("leaving");
      const remaining = new Set(visible());
      const next = pieces.slice(pieces.findIndex(p => p.id === id)+1).find(p => remaining.has(p.id));
      if (!remaining.size && placed.size < pieces.length) {
        pref = query = ""; if (search) search.value = ""; if (select) select.value = ""; filter();
      }
      choose(next?.id ?? visible()[0] ?? null);
      if (active) buttons.get(active)?.scrollIntoView({block:"nearest",inline:"nearest"});
      const timer = window.setTimeout(() => { b.remove(); buttons.delete(id); timers.delete(timer); },removalDuration);
      timers.add(timer);
    }
  };
}
