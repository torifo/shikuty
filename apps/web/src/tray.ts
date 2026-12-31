import { mapName, pieceName, prefNote, type Piece } from "./maps.ts";
import { milliseconds, neighbor, reading, type Level, type Point } from "./rules.ts";
import { REGIONS } from "./regions.ts";
import type { AreaSet } from "./areas.ts";

const sideTray = "(min-width:768px), (orientation:landscape) and (max-height:500px)";
interface Actions {
  select(id: string | null, keyboard: boolean): void;
  ghost(p: Piece, client: Point | null): void;
  drop(p: Piece, client: Point): void;
  pass(round: number): void; // round は一周したときの残りの枚数、まだなら 0
  keep(): boolean; // 選んだカードをもう一度押しても外さない間
  zone(ids: string[]): void; // 絞り込んでいるピース。絞り込んでいなければ空
}
// away は盤面にある（はまった・置きっぱなし）ピースの ID。トレイのカードは消さず隠すので、戻すと元の位置に出る
export function tray(host: HTMLElement, pieces: Piece[], away: ReadonlySet<string>, placed: ReadonlySet<string>, map: string, level: Level, kana: boolean, sets: AreaSet[], actions: Actions, signal: AbortSignal) {
  const byId = new Map(pieces.map(p => [p.id,p]));
  host.innerHTML = '<div class="filters"></div><div class="tray-scroll"><div class="cards" role="listbox" aria-label="ピース"></div><button class="pass" hidden>パス</button><p class="empty" hidden></p></div>';
  const filters = host.querySelector<HTMLElement>(".filters")!, list = host.querySelector<HTMLElement>(".cards")!;
  const order = pieces.map(p => p.id), pass = host.querySelector<HTMLButtonElement>(".pass")!;
  // turn は「1枚ずつ」。トレイには offer の 1 枚だけを出し、置くかパスする
  let query = "", pref = "", selected: string | null = null, active = "", turn = false, offer = "";
  const exits = new Map<string,() => void>(); // パスで山へ戻している途中のカードと、その片付け
  let search: HTMLInputElement | undefined, select: HTMLSelectElement | undefined;
  if (pieces.length > 60 && level !== "hard") {
    search = document.createElement("input"); search.type = "search"; search.placeholder = "名前で探す";
    search.setAttribute("aria-label", "ピースを検索"); filters.append(search);
    search.addEventListener("input", () => { query = reading(search!.value); filter(); }, {signal});
  }
  const prefCodes = map.startsWith("region-") ? REGIONS[Number(map.slice(7))-1].prefCodes : [];
  // 地方の地図は都道府県、北海道は振興局（昔の年は支庁）で絞り込む。並びは町村のコード順（市のコードは振興局の順になっていない）
  const townFirst = (id: string) => (/^\d\d[3-9]/.test(id) ? "0" : "1")+id;
  const base = prefCodes.length > 1 ? prefCodes.map(code => [code,mapName("pref-"+code)])
    : [...new Set([...pieces].sort((a,b) => townFirst(a.id).localeCompare(townFirst(b.id))).flatMap(p => p.subpref ? [p.subpref] : []))].map(area => [area,area.replace(/(総合)?振興局$|国?支庁$/,"")]); // 役所の名前は外して地域の名前だけ見せる
  // 解放した分け方は、見出し（optgroup）を付けて後ろに並べる
  const extra = new Map(sets.flatMap(s => s.groups.map(g => [g.key,g.ids])));
  const groups = [...(base.length > 1 ? base : []), ...sets.flatMap(s => s.groups.map(g => [g.key,g.label]))];
  const inGroup = (p: Piece, group: string) => p.id.startsWith(group) || p.subpref === group || !!extra.get(group)?.has(p.id);
  if (groups.length) {
    const kind = prefCodes.length > 1 ? "都道府県" : "地域";
    select = document.createElement("select"); select.setAttribute("aria-label",kind+"で絞り込み");
    select.add(new Option("すべての"+kind,""));
    if (base.length > 1) for (const [value,label] of base) select.add(new Option(label,value));
    for (const s of sets) {
      const section = document.createElement("optgroup"); section.label = s.name;
      section.append(...s.groups.map(g => new Option(g.label,g.key))); select.append(section);
    }
    filters.append(select);
    select.addEventListener("change", () => { pref = select!.value; filter(); zone(); }, {signal});
  }
  const buttons = new Map<string,HTMLButtonElement>(), names = new Map<string,HTMLElement>();
  const keys = new Map<string,string>();
  for (const [i,p] of pieces.entries()) {
    const button = document.createElement("button");
    button.className = "piece-card c"+p.c; button.dataset.id = p.id; button.setAttribute("role","option");
    const w = Math.max(p.width, .01), h = Math.max(p.height, .01);
    button.innerHTML = `<svg class="thumb" aria-hidden="true" viewBox="${p.left} ${p.top} ${w} ${h}"><path class="piece-fill" d="${p.thumb}"/></svg>`;
    const name = pieceName(p);
    button.setAttribute("aria-label",level === "hard" ? "ピース "+(i+1) : name+" "+p.yomi);
    if (level !== "hard") {
      const title = document.createElement("span");
      title.className = "card-name"; names.set(p.id,title); button.append(title);
      const note = prefNote(p,map,level) || (p.of ? "（"+p.of+"）" : "");
      if (note) {
        const of = document.createElement("span");
        of.className = "of"; of.textContent = note; button.append(of);
      }
    }
    keys.set(p.id,reading(name+" "+p.yomi)); buttons.set(p.id,button); list.append(button);
  }
  function setKana(value: boolean) {
    for (const [id,el] of names) el.textContent = value ? byId.get(id)!.yomi : byId.get(id)!.name;
  }
  setKana(kana);
  const visible = () => [...buttons.keys()].filter(id => !away.has(id) && !buttons.get(id)!.hidden && !exits.has(id));
  const left = () => new Set(order.filter(id => !away.has(id)));
  const leaving = new Map<string,number>();
  function sync() {
    const ids = visible();
    if (!ids.includes(active)) active = ids[0] ?? "";
    for (const [id,b] of buttons) {
      b.tabIndex = id === active ? 0 : -1; b.setAttribute("aria-selected",String(id === selected));
    }
    const empty = host.querySelector<HTMLElement>(".empty")!;
    empty.hidden = !!ids.length;
    empty.textContent = away.size === pieces.length ? "残りは地図の上にあります" : search ? "見つかりません。よみがなでも探せます" : "この地域の残りは地図の上にあります";
  }
  function choose(id: string | null, keyboard = false) {
    if (id) exits.get(id)?.(); // 山へ戻している途中のカードをまた出すときは、先に動きを片付ける
    selected = id; if (id) active = id;
    if (turn && id && id !== offer) { offer = id; filter(); } else sync();
    actions.select(id, keyboard);
  }
  function filter() {
    for (const [id,b] of buttons) b.hidden = (away.has(id) && !leaving.has(id)) || (turn ? id !== offer && !leaving.has(id) && !tucked.has(id) : !inGroup(byId.get(id)!,pref) || !keys.get(id)!.includes(query));
    filters.hidden = turn; pass.hidden = !turn || !offer; pass.disabled = left().size < 2 || passing; host.toggleAttribute("data-pile", left().size > 1);
    if (selected && buttons.get(selected)?.hidden) choose(null);
    else sync();
  }
  // 絞り込みで 1 つも見えないのにピースが残っているときは、絞り込みをやめる
  function widen() {
    if (visible().length || away.size >= pieces.length) return;
    pref = query = ""; if (search) search.value = ""; if (select) select.value = ""; filter(); zone();
  }
  // 全部はまった地域（県）は ✓ を付けて選べなくする。選んでいた所が埋まったら、すべてに戻す
  function markDone() {
    if (!select) return;
    for (const [i,[group,label]] of groups.entries()) {
      const option = select.options[i+1], done = pieces.every(p => !inGroup(p,group) || placed.has(p.id));
      option.disabled = done; option.text = (done ? "✓ " : "")+label;
      if (done && pref === group) { pref = ""; select.value = ""; filter(); zone(); }
    }
  }
  // 1枚ずつのときは絞り込みを使わないので囲まない
  const zone = () => actions.zone(pref && !turn ? pieces.filter(p => inGroup(p,pref)).map(p => p.id) : []);
  function focus() {
    const b = buttons.get(active);
    b?.focus({preventScroll:true}); b?.scrollIntoView({block:"nearest", inline:"nearest"});
  }
  const card = (target: EventTarget | null) => target instanceof Element ? target.closest<HTMLButtonElement>(".piece-card") : null;
  let suppress = false;
  list.addEventListener("click", e => {
    const id = card(e.target)?.dataset.id;
    if (!id || away.has(id) || (suppress && e.detail !== 0)) return;
    choose(turn || actions.keep() || id !== selected ? id : null, e.detail === 0); // 1枚ずつのときは、押しても選んだまま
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
    if (e.button !== 0 || !e.isPrimary || !id || away.has(id)) return;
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
  // 1枚ずつの山。紙のピースらしく、透明にせず重なりで入れ替える（手元のスキル card-rotate の奥行きと、jai-gw の astra の見直し）。
  // 次のピースは最初から今のピースの真下にある。パスは今のピースをつまんで左へ抜き、山の下へ差し込む。下にあったピースは少し持ち上がって落ち着く
  const still = matchMedia("(prefers-reduced-motion: reduce)"), tucked = new Set<string>();
  const pose = (x: number, y: number, tilt: number, turn: number, size: number) => `perspective(600px) translate(${x}px,${y}px) rotateX(${tilt}deg) rotate(${turn}deg) scale(${size})`;
  const shade = (y: number, blur: number, alpha: number) => `drop-shadow(0 ${y}px ${blur}px rgb(45 35 20 / ${alpha}))`;
  let passing = false;
  const passed = new Set<string>(); // この周でパスしたピース。また出てきたら一周した
  function draw(id: string) {
    if (!still.matches) buttons.get(id)?.animate([{transform:pose(0,0,0,0,1)},{transform:pose(0,0,0,0,1),offset:.25},
      {transform:pose(0,-3,-4,0,1.02),filter:shade(5,6,.16),offset:.65},{transform:pose(0,0,0,0,1)}],{duration:440,easing:"cubic-bezier(.25,.65,.3,1)"});
  }
  pass.addEventListener("click", () => {
    const prev = offer, next = neighbor(order,prev,left(),true), card = buttons.get(prev);
    if (!next || passing) return;
    passed.add(prev);
    const round = passed.has(next) ? left().size : 0;
    if (round) passed.clear();
    actions.pass(round);
    if (still.matches || !card) { choose(next); return; }
    passing = true; tucked.add(prev); card.classList.add("lifting");
    const tuck = card.animate([
      {transform:pose(0,0,0,0,1),filter:shade(1,1,.16),easing:"cubic-bezier(.3,0,.35,1)"},
      {transform:pose(-6,-6,-5,-2,1.03),filter:shade(8,10,.22),offset:.2,easing:"cubic-bezier(.3,0,.35,1)"},
      {transform:pose(-74,-2,4,-5,1.02),filter:shade(8,10,.2),offset:.56,easing:"cubic-bezier(.25,.65,.3,1)"},
      {transform:pose(10,10,0,0,.99),filter:shade(1,1,.1)}],{duration:360,fill:"forwards"});
    const timer = window.setTimeout(() => card.classList.replace("lifting","tucking"), 200); // 横へ抜けきったところで、山の下側へ回す
    const settle = () => {
      if (!exits.delete(prev)) return;
      clearTimeout(timer); passing = false; tucked.delete(prev); card.classList.remove("lifting","tucking"); tuck.cancel(); if (!signal.aborted) filter();
    };
    exits.set(prev,settle); choose(next); draw(next);
    void tuck.finished.then(settle,() => {});
  }, {signal});
  const removalDuration = milliseconds(getComputedStyle(host).getPropertyValue("--card-exit"));
  signal.addEventListener("abort", () => leaving.forEach(clearTimeout), {once:true});
  filter(); markDone();
  return { choose, markDone, setKana, deselect() { selected = null; sync(); }, scrollTo(id: string) { buttons.get(id)?.scrollIntoView({block:"nearest",inline:"nearest"}); }, first(all = false) { if (all) widen(); const ids = visible(); return ids.includes(active) ? active : ids[0]; }, focus,
    // 1枚ずつに切り替えると、選んでいる・見ているピースから順に出す
    setTurn(on: boolean) {
      for (const settle of [...exits.values()]) settle();
      turn = on; host.classList.toggle("turn", on); passed.clear(); zone();
      const l = left(); offer = [selected, active].find(id => id && l.has(id)) ?? order.find(id => l.has(id)) ?? "";
      filter(); if (on && offer) choose(offer);
      if (!on && !visible().length) widen();
      if (active) buttons.get(active)?.scrollIntoView({block:"nearest",inline:"nearest"});
    },
    give(id: string) {
      const b = buttons.get(id)!; clearTimeout(leaving.get(id)); leaving.delete(id);
      b.classList.remove("leaving"); b.disabled = false;
      if (turn && !offer) { offer = id; filter(); choose(id); } else filter();
    },
    // play.ts が先に away へ入れてから呼ぶ。置きっぱなしのときは次のカードへ進めない
    take(id: string, advance: boolean) {
      passed.delete(id);
      const b = buttons.get(id)!; b.disabled = true; b.classList.add("leaving");
      leaving.set(id,window.setTimeout(() => { leaving.delete(id); b.classList.remove("leaving"); b.hidden = true; },removalDuration));
      if (!turn && !visible().length) widen();
      // 抜いたカードのとなりに留まる（置きっぱなしでも先頭へ戻さない）。1枚ずつのときは次のピースを出す
      const next = turn ? neighbor(order,id,left(),true) : neighbor(order,id,new Set(visible()));
      if (next) active = next;
      if (turn && !next) { offer = ""; filter(); }
      choose(advance || turn ? next ?? null : null);
      if (turn && next) draw(next);
      if (active) buttons.get(active)?.scrollIntoView({block:"nearest",inline:"nearest"});
    }
  };
}
