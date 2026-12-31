import { cityIds, counts, isCity, isWards, latestYear, loadMap, mapName, mapTitle, openMap, pieceName, prefNote, years, wardIds, type MapData, type Piece } from "./maps.ts";
import { areas, areaSets } from "./areas.ts";
import { mapView } from "./map-view.ts";
import { best, cleared, configure, finish, progress, save, saved, settings, unlocked, type Progress } from "./store.ts";
import { arrange, contains, direction, farArea, formatTime, milliseconds, nearArea, placement, stickGap, type Level, type Point } from "./rules.ts";
import { icon } from "./icons.ts";
import { clock } from "./clock.ts";
import { shareButton } from "./share.ts";
import { tray } from "./tray.ts";

export function mount(root: HTMLElement, {year,id,level,restart}: {year:string; id:string; level:Level; restart:()=>void}) {
  const controller = new AbortController(), {signal} = controller;
  const name = mapTitle(id);
  configure({year,map:id,level});
  const backTo = history.state?.area ? "制覇の地図へ" : history.state?.rank ? "ランキングへ" : "ホームへ";
  root.innerHTML = `<main class="play"><header class="bar"><a class="back" href="#/" aria-label="戻る">${icon("back")}</a>
    <h1>${name}${year === latestYear() ? "" : `<small>${year}年</small>`}</h1><span class="count"></span><span class="clock"></span><div class="progress"><i></i></div></header>
    <div class="board${level === "easy" && id.startsWith("region-") ? " region" : ""}"><div class="map-host"></div><aside class="tray" aria-label="ピーストレイ"></aside></div></main>`;
  const host = root.querySelector<HTMLElement>(".map-host")!, side = root.querySelector<HTMLElement>(".tray")!;
  let persist = () => {};
  openMap(host,year,id,signal,ready);
  function ready(data: MapData) {
    const pieces = new Map(data.pieces.map(p => [p.id,p]));
    const state: Progress = progress(year,id,level,[...pieces.keys()],data.view) ?? { order:arrange(data.pieces,level),placed:[],loose:{},seconds:0,hints:0,...(settings().limit && {limit:settings().limit*60}) };
    // away は盤面にあるピース（はまった・置きっぱなし）。loose は置きっぱなしのピースの中心（データ座標）
    const placed = new Set(state.placed), loose = state.loose, away = new Set([...placed,...Object.keys(loose)]);
    const ordered = state.order.map(key => pieces.get(key)!);
    // くっついた置きっぱなしのピースの塊。同じ塊のピースは同じ Set を持つ。塊は片付けでトレイへ戻さない
    const groups = new Map<string,Set<string>>(), index = new Map(data.pieces.map((p,i) => [p.id,i]));
    for (const ids of state.groups ?? []) { const g = new Set(ids); for (const key of ids) groups.set(key,g); }
    const members = (key: string) => [...(groups.get(key) ?? [key])];
    const singles = () => Object.keys(loose).some(key => !groups.has(key));
    const view = mapView(host,data,"play",signal,level);
    const time = clock(root.querySelector(".clock")!,state.seconds,signal,state.extra ? 0 : state.limit ?? 0,()=>timeUp());
    let {kana,introduced,turn} = settings(), tutorial = !introduced && !away.size;
    const messageDuration = milliseconds(getComputedStyle(host).getPropertyValue("--message-duration"));
    let known = saved(year,id,level); // このタブが最後に読み書きした記録。違っていれば、別のタブで進んでいる
    let done = false, completed = false, selected: string | null = null, messageTimer = 0;
    const tries = new Map<string,number>();
    host.insertAdjacentHTML("beforeend",`<div class="map-tools"><button class="hint">${icon("hint")}ヒント<span class="hint-count">${state.hints || ""}</span></button><button class="kana">かな</button><button class="turn-toggle">1枚ずつ</button><button class="tidy" hidden>${icon("tidy")}片付ける</button></div>
      <div class="messages" role="status" aria-live="polite"><p class="toast" hidden></p><p class="sr"></p><p class="tutorial" hidden>光っている場所へ運ぶか、そこをタップ</p></div><i class="cross" hidden></i>`);
    const tools = host.querySelector<HTMLElement>(".map-tools")!, turnButton = host.querySelector<HTMLButtonElement>(".turn-toggle")!;
    const kanaButton = host.querySelector<HTMLButtonElement>(".kana")!, tidyButton = host.querySelector<HTMLButtonElement>(".tidy")!, toast = host.querySelector<HTMLElement>(".toast")!,
      intro = host.querySelector<HTMLElement>(".tutorial")!, cross = host.querySelector<HTMLElement>(".cross")!;
    const ghost = document.createElementNS("http://www.w3.org/2000/svg","svg");
    ghost.classList.add("drag-ghost"); ghost.setAttribute("aria-hidden","true"); root.append(ghost);
    const ghostPath = document.createElementNS(ghost.namespaceURI,"path"); ghost.append(ghostPath);
    const ghostText = level === "hard" ? null : document.createElementNS("http://www.w3.org/2000/svg","text");
    if (ghostText) { ghostText.setAttribute("text-anchor","middle"); ghostText.setAttribute("dy",".35em"); ghost.append(ghostText); }
    let ghostId = "", ghostPoint: Point | null = null;
    function moveGhost(p: Piece, client: Point | null) {
      ghostPoint = client;
      ghost.classList.toggle("visible",!!client);
      if (!client) return;
      if (p.id !== ghostId) {
        ghostPath.setAttribute("class","piece-fill c"+p.c); ghostPath.setAttribute("d",p.d); ghostId = p.id;
      }
      ghostPath.setAttribute("transform",`translate(${client.join(" ")}) scale(${view.scale()}) translate(${-p.center[0]} ${-p.center[1]})`);
      if (!ghostText) return;
      ghostText.textContent = [prefNote(p,id,level),kana ? p.yomi : p.name].filter(Boolean).join(" ");
      const s = view.scale(), b = ghostText.getBBox(), half = b.height/2;
      let y = client[1];
      if (!view.roomy(p,b)) {
        y = client[1]+(p.top-p.center[1])*s-6-half;
        if (y < half) y = client[1]+(p.top+p.height-p.center[1])*s+6+half; // 画面の上からはみ出すときは下へ
      }
      ghostText.setAttribute("x",String(client[0])); ghostText.setAttribute("y",String(y));
    }
    function count() {
      root.querySelector(".count")!.textContent = placed.size+" / "+pieces.size;
      root.querySelector<HTMLElement>(".progress i")!.style.width = 100*placed.size/pieces.size+"%";
    }
    const called = (p: Piece) => kana ? p.yomi : pieceName(p);
    for (const key of placed) view.show(pieces.get(key)!);
    for (const [key,point] of Object.entries(loose)) view.setLoose(pieces.get(key)!,point);
    tidyButton.hidden = !singles();
    let cursor: Point = [0,0], cursorAnchor: Point = [0,0];
    function mark(point: Point) {
      // Each arm of the cross extends 13px from its center.
      const clamp = (value: number, size: number) => {
        const edge = Math.min(13, size/2);
        return Math.min(size-edge, Math.max(edge, value));
      };
      cursor = [clamp(point[0],view.canvas.clientWidth), clamp(point[1],view.canvas.clientHeight)];
      cursorAnchor = view.local(cursor);
      cross.style.left = cursor[0]+"px"; cross.style.top = cursor[1]+"px"; cross.hidden = false;
    }
    view.onChange(() => {
      if (ghostPoint) moveGhost(pieces.get(ghostId)!,ghostPoint);
      if (!cross.hidden) mark(view.screen(cursorAnchor));
    });
    const cards = tray(side,ordered,away,placed,id,level,kana,areaSets(areas(),id,data.pieces,unlocked(years())),{
      select(key,keyboard) {
        view.selectLoose(null);
        if (key !== selected) {
          if (tutorial && key) view.hint(pieces.get(key)!);
          else view.clearHint();
        }
        selected = key;
        if (keyboard && key) { view.canvas.focus(); mark([view.canvas.clientWidth/2,view.canvas.clientHeight/2]); }
      }, ghost:moveGhost, keep:()=>tutorial,
      zone(ids) { view.zone(ids.length ? data.border(new Set(ids)) : ""); },
      pass(round) {
        state.passes = (state.passes ?? 0)+1; persist();
        if (round) message(`一周しました。残りは ${round} 枚です`);
      },
      drop(p,client) {
        const r = view.canvas.getBoundingClientRect();
        const onMap = client[0]>=r.left && client[0]<r.right && client[1]>=r.top && client[1]<r.bottom;
        attempt(p,[client[0]-r.left,client[1]-r.top],"drag",onMap);
      }
    },signal);
    function updateKana() { view.setKana(kana); cards.setKana(kana); kanaButton.setAttribute("aria-pressed",String(kana)); }
    function updateTurn() { cards.setTurn(turn); turnButton.setAttribute("aria-pressed",String(turn)); }
    count(); updateKana(); if (turn) updateTurn(); else turnButton.setAttribute("aria-pressed","false");
    persist = () => {
      if (done || saved(year,id,level) !== known) return; // 別のタブで進んだ記録を、古い記録で消さない
      state.seconds = time.seconds(); state.placed = [...placed]; state.groups = [...new Set(groups.values())].map(g => [...g]); save(year,id,level,state); known = saved(year,id,level);
    };
    // 別のタブで進んでいたら、その続きを開き直す
    const sync = () => { if (!completed && !document.hidden && saved(year,id,level) !== known) restart(); };
    function message(text: string) {
      clearTimeout(messageTimer); toast.textContent = text; toast.hidden = false;
      messageTimer = window.setTimeout(() => { toast.hidden = true; toast.textContent = ""; },messageDuration);
    }
    // 置き損ねて置きっぱなしにしたピース。ほかのピースに触るまで、ヒントはこれを指す（選択は外れていたり、1枚ずつだと次のピースに移っていたりする）
    let missed: string | null = null;
    side.addEventListener("pointerdown",() => { missed = null; },{signal,capture:true});
    side.addEventListener("keydown",() => { missed = null; },{signal,capture:true});
    function hint(manual: boolean, key = (missed && missed in loose ? missed : null) ?? selected ?? cards.first() ?? Object.keys(loose)[0] ?? cards.first(true)) {
      if (!key || done) return;
      // EASY・はじめての案内・2 回外したときはピンポイント。NORMAL は正解のあたり、HARD は「ここではない」所
      const p = pieces.get(key)!, i = data.pieces.indexOf(p), centers = data.pieces.map(q => q.center);
      const pin = tutorial || !manual || level === "easy";
      const area = pin ? [] : (level === "normal" ? nearArea(centers,data.neighbors,i) : farArea(centers,data.neighbors,i)).map(j => data.pieces[j]);
      const show = () => area.length ? view.area(area,level === "hard") : view.hint(p); // 1 ピースの地図ではピンポイント
      // 2 回外したときの自動のヒントは置きっぱなしのピースの場所。1枚ずつで次のピースを選んだままだと、光った所をタップして別のピースを置いてしまうので外す
      if (key in loose) {
        if (manual) { if (selected !== key) selectLoose(key); } // 選んだ状態にして、どのピースのヒントか見せる。光った所をタップすれば置ける
        else if (selected !== key) { selectLoose(null); cards.deselect(); }
        show();
      }
      else {
        const selectionShowsHint = tutorial && key !== selected;
        cards.choose(key);
        if (!selectionShowsHint) show();
      }
      if (manual) { state.hints++; persist(); host.querySelector(".hint-count")!.textContent = String(state.hints); }
      if (!tutorial) message((level === "hard" ? "" : called(p)+"：")+(!area.length ? "光っている場所を見てください" : level === "normal" ? "光っている範囲のどこかです" : "暗い所ではありません"));
    }
    function selectLoose(key: string | null) {
      selected = key; view.selectLoose(key);
      if (!key) return;
      missed = null;
      cards.deselect(); view.clearHint();
      if (level !== "hard") message(called(pieces.get(key)!));
    }
    // 置きっぱなしのピースをトレイへ戻す。保存と「片付ける」の表示は呼び出し側で更新する
    function bench(key: string) {
      if (selected === key) selectLoose(null); // 先に外す（1枚ずつのときは戻したピースを選び直すため）
      delete loose[key]; view.dropLoose(key); away.delete(key); cards.give(key);
    }
    function loosened() { tidyButton.hidden = !singles(); persist(); }
    // 塊を、記録の位置から d だけずらして描く（d を省くと記録の位置に戻す）
    function drawGroup(key: string, d: Point = [0,0]) {
      for (const m of members(key)) view.setLoose(pieces.get(m)!,[loose[m][0]+d[0],loose[m][1]+d[1]],false);
      view.labelLayout();
    }
    // 動かした塊が、隣の置きっぱなしのピースと正しく並んでいれば、そろえてくっつける（くっついた先の隣もまた調べる）
    function join(key: string) {
      const s = view.scale(), center = (m: string) => pieces.get(m)!.center, near = (m: string) => data.neighbors[index.get(m)!].map(i => data.pieces[i].id);
      const close = (gap: Point, other: string) => { const q = pieces.get(other)!; return placement("drag",level,[gap[0]*s,gap[1]*s],Math.min(q.width,q.height)*s,false,true) === "correct"; };
      let joined = false;
      for (let found = stickGap(members(key),loose,center,near,close); found; found = stickGap(members(key),loose,center,near,close)) {
        for (const m of members(key)) loose[m] = [loose[m][0]+found.gap[0],loose[m][1]+found.gap[1]];
        const g = new Set([...members(key),...members(found.other)]);
        for (const m of g) groups.set(m,g);
        joined = true;
      }
      if (!joined) return;
      drawGroup(key); navigator.vibrate?.(8);
      message(`${members(key).length}枚がくっつきました`);
    }
    function attempt(p: Piece, point: Point, mode: "tap" | "drag", onMap = true) {
      if (done || placed.has(p.id)) return;
      if (state.limit && !state.extra && time.seconds() >= state.limit) { timeUp(); return; } // 時計の描き直しを待たず、締め切りのあとは置かせない
      const at = view.local(point), target = view.screen(p.center), wasLoose = p.id in loose;
      const delta: Point = [target[0]-point[0],target[1]-point[1]];
      const result = placement(mode,level,delta,Math.min(p.width,p.height)*view.scale(),mode === "tap" && contains(p.polygons,at),onMap);
      if (result === "cancel") { if (wasLoose) { if (groups.has(p.id)) drawGroup(p.id); else { bench(p.id); loosened(); } } return; }
      if (result === "loose") {
        const keep = view.local([Math.min(view.canvas.clientWidth,Math.max(0,point[0])),Math.min(view.canvas.clientHeight,Math.max(0,point[1]))]);
        if (groups.has(p.id)) { const d: Point = [keep[0]-loose[p.id][0],keep[1]-loose[p.id][1]]; for (const m of members(p.id)) loose[m] = [loose[m][0]+d[0],loose[m][1]+d[1]]; drawGroup(p.id); }
        else { loose[p.id] = keep; view.setLoose(p,keep); }
        missed = p.id;
        if (wasLoose) { if (selected === p.id) selectLoose(null); }
        else { away.add(p.id); cards.take(p.id,false); }
        tries.set(p.id,(tries.get(p.id) ?? 0)+1);
        if (level === "easy") {
          if (tries.get(p.id) === 2) hint(false,p.id);
          message("もう少し"+direction(delta));
        }
        join(p.id); loosened(); return;
      }
      view.clearHint(); if (!introduced) configure({introduced:introduced = true});
      tutorial = false; intro.hidden = true; toast.hidden = true;
      const together = members(p.id), d: Point = wasLoose ? [at[0]-loose[p.id][0],at[1]-loose[p.id][1]] : [0,0];
      for (const m of together) {
        const q = pieces.get(m)!, from: Point = m === p.id ? at : [loose[m][0]+d[0],loose[m][1]+d[1]];
        groups.delete(m);
        if (wasLoose) { delete loose[m]; view.dropLoose(m); if (selected === m) selectLoose(null); }
        else away.add(m);
        placed.add(m); view.show(q,from);
      }
      host.querySelector(".sr")!.textContent = together.map(m => pieces.get(m)!.name).join("、")+"を置きました"+(p.now && together.length === 1 ? "。今の"+p.now : "");
      view.labelLayout();
      if (!wasLoose) cards.take(p.id,true);
      count(); cards.markDone();
      if (together.length > 1) message(`${together.length}枚まとめてはまりました`);
      else if (p.now) message(called(p)+"（今の"+p.now+"）");
      else if (!view.labelVisible(p.id)) message(called(p));
      navigator.vibrate?.(12);
      if (placed.size === pieces.size) complete(); else loosened();
    }
    view.canvas.addEventListener("click",e => {
      if (ignoreClick) { ignoreClick = false; return; }
      if (!selected) return;
      const r = view.canvas.getBoundingClientRect(); attempt(pieces.get(selected)!,[e.clientX-r.left,e.clientY-r.top],"tap");
    },{signal});
    // 置きっぱなしのピースは押した所のずれを保ったままつかむ。2 本目の指が触れたらやめてピンチに任せる
    let grab: { p: Piece; pointer: number; start: Point; offset: Point; moved: boolean } | null = null, ignoreClick = false;
    function cancelGrab() {
      if (!grab) return;
      if (grab.moved) { if (groups.has(grab.p.id)) drawGroup(grab.p.id); else { moveGhost(grab.p,null); view.holdLoose(grab.p.id,false); } }
      grab = null;
    }
    view.canvas.addEventListener("pointerdown",e => {
      ignoreClick = false; // タッチの click は pointerup よりかなり遅れて届くので、次に触るまで消さない
      if (grab) { if (e.pointerId !== grab.pointer) cancelGrab(); return; }
      const key = e.isPrimary && e.button === 0 && e.target instanceof Element ? e.target.closest(".loose")?.getAttribute("data-id") : null;
      if (!key || done) return;
      const r = view.canvas.getBoundingClientRect(), center = view.screen(loose[key]);
      grab = { p:pieces.get(key)!, pointer:e.pointerId, start:[e.clientX,e.clientY], offset:[r.left+center[0]-e.clientX,r.top+center[1]-e.clientY], moved:false };
      view.canvas.setPointerCapture(e.pointerId);
      if (level !== "hard") message(called(grab.p));
    },{signal});
    view.canvas.addEventListener("pointermove",e => {
      if (!grab || e.pointerId !== grab.pointer) return;
      if (!grab.moved) {
        if (Math.hypot(e.clientX-grab.start[0],e.clientY-grab.start[1]) < 4) return;
        grab.moved = true; if (!groups.has(grab.p.id)) view.holdLoose(grab.p.id,true);
      }
      if (groups.has(grab.p.id)) {
        const r = view.canvas.getBoundingClientRect(), now = view.local([e.clientX+grab.offset[0]-r.left,e.clientY+grab.offset[1]-r.top]), base = loose[grab.p.id];
        drawGroup(grab.p.id,[now[0]-base[0],now[1]-base[1]]);
      } else moveGhost(grab.p,[e.clientX+grab.offset[0],e.clientY+grab.offset[1]]);
    },{signal});
    function release(e: PointerEvent) {
      if (!grab || e.pointerId !== grab.pointer) return;
      const {p,moved,offset} = grab, up = e.type === "pointerup";
      cancelGrab(); ignoreClick = true;
      if (!up) return;
      if (!moved) { selectLoose(selected === p.id ? null : p.id); return; }
      const r = view.canvas.getBoundingClientRect();
      const onMap = e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom;
      attempt(p,[e.clientX+offset[0]-r.left,e.clientY+offset[1]-r.top],"drag",onMap);
    }
    view.canvas.addEventListener("pointerup",release,{signal}); view.canvas.addEventListener("pointercancel",release,{signal});
    view.canvas.addEventListener("blur",()=> { cross.hidden = true; },{signal});
    view.canvas.addEventListener("keydown",e => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.key === "Enter" && e.repeat)) return;
      if (e.key === "Escape") { cards.focus(); return; }
      if (["+","=","-","0"].includes(e.key)) { e.preventDefault(); view.magnify(e.key === "0" ? 0 : e.key === "-" ? 1/1.6 : 1.6, cross.hidden ? undefined : cursor); return; }
      if (!selected || done) return;
      const step = e.shiftKey ? 4 : 24;
      const moves: Record<string,Point> = {ArrowUp:[0,-step],ArrowDown:[0,step],ArrowLeft:[-step,0],ArrowRight:[step,0]};
      if (cross.hidden) mark([view.canvas.clientWidth/2,view.canvas.clientHeight/2]);
      if (moves[e.key]) { e.preventDefault(); const d = moves[e.key]; mark([cursor[0]+d[0],cursor[1]+d[1]]); }
      if (e.key === "Enter") { e.preventDefault(); const p = pieces.get(selected)!; attempt(p,cursor,"tap"); if (p.id in loose) selectLoose(p.id); }
    },{signal});
    kanaButton.addEventListener("click",()=> { kana = !kana; configure({kana}); updateKana(); },{signal});
    turnButton.addEventListener("click",()=> { turn = !turn; configure({turn}); updateTurn(); },{signal});
    tidyButton.addEventListener("click",()=> { for (const key of Object.keys(loose)) if (!groups.has(key)) bench(key); loosened(); },{signal});
    host.querySelector(".hint")!.addEventListener("click",()=>hint(true),{signal});
    document.addEventListener("visibilitychange",()=> { if (document.hidden) persist(); else sync(); },{signal});
    window.addEventListener("pagehide",persist,{signal});
    window.addEventListener("pageshow",sync,{signal}); // 「戻る」で前の画面がそのまま出たとき
    window.addEventListener("storage",sync,{signal});
    signal.addEventListener("abort",()=> { clearTimeout(messageTimer); ghost.remove(); },{once:true});
    if (tutorial) {
      const largest = data.pieces.reduce((a,b) => a.area >= b.area ? a : b);
      intro.hidden = false; cards.choose(largest.id); cards.scrollTo(largest.id);
    } else if (!away.size && (data.frame[2] < data.view[0] || data.frame[3] < data.view[1])) message("離島は「全体」で見えます");
    // 時間切れ。続けると経過時間に切り替えて最後まで測る。ホームへ戻っても、途中の記録は残す
    function timeUp() {
      if (done || signal.aborted) return;
      persist(); done = true; cross.hidden = true; side.hidden = true; tools.hidden = true; view.clearHint();
      const board = root.querySelector<HTMLElement>(".board")!; board.classList.add("finished");
      board.insertAdjacentHTML("beforeend",`<section class="result timeup"><div role="status" aria-live="polite"><h2 tabindex="-1">時間切れ</h2><p class="result-time">${placed.size} / ${pieces.size}</p><p>${state.limit!/60}分で置けた数</p></div>
        <button class="primary next">このまま続ける</button><div class="result-sub"><button class="again">もう一度</button><a class="button" href="#/">${backTo}</a></div></section>`);
      const sheet = board.querySelector<HTMLElement>(".timeup")!;
      sheet.querySelector("h2")!.focus({preventScroll:true});
      sheet.querySelector(".again")!.addEventListener("click",()=> { save(year,id,level,null); restart(); },{signal});
      sheet.querySelector(".next")!.addEventListener("click",()=> {
        state.extra = true; time.free(state.limit!); done = false; sheet.remove(); board.classList.remove("finished"); // 時間切れの画面を見ていた間は数えない
        side.hidden = false; tools.hidden = false; view.canvas.focus(); persist(); sync();
      },{signal});
    }
    function complete() {
      done = completed = true; time.stop(); state.seconds = Math.floor(time.seconds());
      const before = unlocked(years()), record = best(year,id,level), improved = finish(year,id,level,state.seconds), now = unlocked(years());
      const opened = [now.forecast && !before.forecast && "天気予報の地域", now.local && !before.local && "細かい地域"].filter(Boolean);
      const gap = record === null ? 0 : record-state.seconds;
      const compare = record === null ? "" : `<p class="stats">${gap > 0 ? "前の" : "自己"}ベスト ${formatTime(record)} ${gap > 0 ? "より "+formatTime(gap)+" 速い" : gap < 0 ? "まで、あと "+formatTime(-gap) : "と同じ"}</p>`;
      view.showAll(); view.zone(""); cross.hidden = true; side.hidden = true; tidyButton.hidden = true; turnButton.hidden = true;
      host.querySelector<HTMLButtonElement>(".hint")!.hidden = true;
      const board = root.querySelector<HTMLElement>(".board")!; board.classList.add("finished");
      board.insertAdjacentHTML("beforeend",`<section class="result"><button class="dismiss" aria-label="結果を閉じる">${icon("close")}</button>
        <div aria-live="polite" role="status"></div><a class="button primary next"></a><div class="result-sub"><button class="again">もう一度</button><a class="button" href="#/">${backTo}</a></div></section>`);
      const sheet = board.querySelector<HTMLElement>(".result")!;
      sheet.querySelector('[role="status"]')!.innerHTML = `<h2 tabindex="-1">${name}、完成！</h2><p class="result-time">${formatTime(state.seconds)}</p><p>ヒント ${state.hints} 回</p>${state.passes || turn ? `<p>パス ${state.passes ?? 0} 回</p>` : ""}${state.limit ? `<p>${state.limit/60}分${state.extra ? "を超えて" : "以内に"}完成</p>` : ""}${improved && record !== null ? '<p class="best-badge">自己ベスト更新</p>' : ""}${compare}${opened.length ? `<p class="opened">${icon("check")}都道府県の地図を「${opened.join("」「")}」で絞り込めるようになりました</p>` : ""}`;
      sheet.querySelector(".result-time")!.before(shareButton(data,level,state.seconds,signal));
      const link = sheet.querySelector<HTMLAnchorElement>(".next")!;
      if (isCity(id)) {
        sheet.querySelector("h2")!.insertAdjacentHTML("afterend",`<p class="result-origin">${year}年の ${pieces.size} 市町村</p>`);
        const boundary = document.createElement("button");
        boundary.className = "boundary"; boundary.textContent = "昔の境界"; boundary.setAttribute("aria-pressed","true");
        kanaButton.after(boundary);
        let united = false;
        function unite(on: boolean) {
          united = on; view.unite(on); boundary.setAttribute("aria-pressed",String(!on));
        }
        const timer = window.setTimeout(()=>unite(true),700);
        signal.addEventListener("abort",()=>clearTimeout(timer),{once:true});
        boundary.addEventListener("click",()=> { clearTimeout(timer); unite(!united); },{signal});
        const cities = cityIds(year), index = cities.indexOf(id);
        const rest = [...cities.slice(index+1),...cities.slice(0,index)].filter(key => !cleared(year,key));
        const next = rest.find(key => key.startsWith(id.slice(0,7))) ?? rest[0];
        if (next) {
          link.innerHTML = `<small>次の市</small>${mapName(next)}`; link.href = "#/play/"+year+"/"+next+"/"+level;
        } else {
          link.remove();
        }
      } else if (isWards(id)) {
        // 同じ県のまだの市 → ほかの県のまだの市 → 次の市
        const cities = wardIds(year), index = cities.indexOf(id), rest = [...cities.slice(index+1),...cities.slice(0,index)];
        const left = rest.filter(key => !cleared(year,key)), next = left.find(key => key.startsWith(id.slice(0,7))) ?? left[0] ?? rest[0];
        link.innerHTML = `<small>次の市の区</small>${mapName(next)}`; link.href = "#/play/"+year+"/"+next+"/"+level;
      } else if (id === "japan") {
        link.textContent = "都道府県"; link.href = "#/";
        link.addEventListener("click",()=>configure({map:"pref-01"}),{signal});
      } else if (id.startsWith("region-")) {
        const next = "region-"+(Number(id.slice(7))%8+1);
        link.innerHTML = `<small>次の地方</small>${mapName(next).replace(/地方$/, "")}`; link.href = "#/play/"+year+"/"+next+"/"+level;
      } else {
        const size = counts(year), prefs = Object.keys(size).filter(key => key.startsWith("pref-")).sort();
        const next = prefs[(prefs.indexOf(id)+1)%prefs.length];
        link.href = "#/play/"+year+"/"+next+"/"+level;
        link.innerHTML = `<small>次の都道府県</small>${mapName(next)}`;
        link.style.visibility = "hidden"; // となりの県が決まるまで出さない（押す直前に行き先が変わらないように）。遅い回線では、1 秒で「次の都道府県」に決める
        const show = () => { link.style.visibility = ""; }, late = window.setTimeout(show,1000);
        void loadMap(year,"japan",signal).then(japan => {
          if (signal.aborted || !link.style.visibility) return;
          const index = japan.pieces.findIndex(p => p.id === id.slice(5));
          const neighbor = japan.neighbors[index].map(i => "pref-"+japan.pieces[i].id).find(key => key in size && !cleared(year,key));
          if (neighbor) {
            link.href = "#/play/"+year+"/"+neighbor+"/"+level;
            link.innerHTML = `<small>となり</small>${mapName(neighbor)}`;
          }
        }).catch(()=> { /* Keep the next prefecture link if the neighbors cannot be loaded. */ }).finally(()=> { clearTimeout(late); show(); });
      }
      sheet.querySelector("h2")!.focus({preventScroll:true});
      sheet.querySelector(".again")!.addEventListener("click",restart,{signal});
      sheet.querySelector(".dismiss")!.addEventListener("click",()=> { sheet.remove(); view.canvas.focus(); },{signal});
    }
  }
  return () => { persist(); controller.abort(); };
}
