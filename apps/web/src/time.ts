import { timeMap, type TimeMap, type Name } from "./time-map.ts";
import { advance, countAt } from "./time-rules.ts";
import { icon } from "./icons.ts";
import { mapName } from "./maps.ts";

const ERAS = [["昭和の大合併",1953,1961],["平成の大合併",1999,2010]] as const;
const format = (n: number) => Math.round(n).toLocaleString("ja-JP");

// 全国と県を行き来するとき、見ていた年と再生中かどうかを次の画面へ持ち越す
let carry: { year: number; playing: boolean } | null = null;

export function mount(root: HTMLElement, {id,restart}: {id: string; restart: () => void}) {
  const controller = new AbortController(), {signal} = controller, from = carry;
  carry = null;
  root.innerHTML = `<main class="time"><header class="bar"><a class="back" href="#/" aria-label="戻る">${icon("back")}</a><h1>${id === "japan" ? "時代を追う" : mapName(id)}</h1></header>
    <div class="map-host"><div class="time-stage"></div><p class="load" role="status">読み込み中…</p>
      <div class="time-now" hidden><strong></strong><span></span><small hidden></small></div>
      <div class="place-info time-pick" aria-live="polite" hidden></div></div>
    <div class="timeline" aria-disabled="true"><button class="button primary time-play" data-state="play" aria-label="再生" disabled>${icon("play")}${icon("pause")}${icon("replay")}</button>
      <div class="time-track" role="slider" tabindex="0" aria-label="年" aria-disabled="true"><div class="era-row"></div><div class="time-bars"></div><div class="time-bars past"></div><div class="time-thumb"></div><div class="time-ticks"></div></div></div></main>`;
  const host = root.querySelector<HTMLElement>(".map-host")!, stage = host.querySelector<HTMLElement>(".time-stage")!;
  const now = host.querySelector<HTMLElement>(".time-now")!, [yearText,countText] = [now.querySelector("strong")!,now.querySelector("span")!], ratio = now.querySelector("small")!;
  const info = host.querySelector<HTMLElement>(".time-pick")!, panel = root.querySelector<HTMLElement>(".timeline")!;
  const button = panel.querySelector<HTMLButtonElement>(".time-play")!, track = panel.querySelector<HTMLElement>(".time-track")!;

  const nation = id === "japan";
  let chosen = ""; // 全国で、キーで選んでいる県
  // 全国で県を選んだら、同じ年のまま、その県だけの地図へ移る。戻る矢印で全国に戻れるよう履歴に積む
  const openPref = (code: string) => { history.pushState({fromHome:true},"","#/time/pref-"+code); restart(); };
  function onPick(pick: { names: Name[]; now: number; pref: string } | null) {
    if (nation) {
      chosen = ""; info.hidden = true;
      if (pick?.pref) openPref(pick.pref);
      return;
    }
    info.hidden = !pick;
    if (!pick) return;
    info.replaceChildren();
    pick.names.forEach(({name,from},i) => {
      if (i) info.insertAdjacentHTML("beforeend",icon("arrow"));
      const span = document.createElement("span");
      if (from !== null) { // 年を名前の真上に置き、読み上げでは年が先に来る
        const small = document.createElement("small");
        small.innerHTML = `${from}<span class="sr">年</span>`;
        span.append(small);
      }
      span.append(name || "海");
      if (i === pick.now) span.className = "now";
      info.append(span);
    });
  }

  let map: TimeMap, year = 0, first = 0, span = 1, playing = false, touched = false, raf = 0, frame = 0, last = 0, pending = 0, rect: DOMRect | null = null;
  let shownYear = "", shownCount = "";
  const atEnd = () => year >= map.end;
  // 全国は 1950 年の地図より前は総務省の数、それからは地図から東京 23 区と北方領土の 6 村を除いて公式の数え方に合わせる
  const total = (y: number) => !nation ? map.count(y) : y < 1950.75 ? countAt(y) : map.count(y)-29;
  const unit = id === "pref-13" || id === "region-3" ? "市区町村" : "市町村";
  const amount = (gap: string) => (atEnd() || (!nation && map.years.includes(year)) ? format(total(year)) : "約"+gap+format(nation ? Math.round(total(year)/100)*100 : total(year) < 100 ? total(year) : Math.round(total(year)/10)*10))+gap+unit;
  const valueText = () => Math.floor(year)+"年、"+amount("");
  function describe() {
    track.setAttribute("aria-valuenow",String(Math.floor(year)));
    track.setAttribute("aria-valuetext",valueText());
  }
  function render() {
    map.set(year,true);
    track.style.setProperty("--p",String(Math.min(1,Math.max(0,(year-first)/span))));
    const y = Math.floor(year)+"年", stopped = atEnd() && !playing, c = amount(" ");
    if (c !== shownCount) countText.textContent = shownCount = c;
    if (y !== shownYear) { yearText.textContent = shownYear = y; describe(); }
    ratio.hidden = !stopped;
  }
  function showButton() {
    const state = playing ? "pause" : atEnd() ? "replay" : "play";
    if (button.dataset.state === state) return;
    button.dataset.state = state;
    button.setAttribute("aria-label",{play:"再生",pause:"一時停止",replay:"最初から"}[state]);
  }
  function tick(t: number) {
    const seconds = Math.min(.1,(t-last)/1000);
    last = t;
    year = advance(year,seconds,map.end); render();
    if (atEnd()) stop(); else raf = requestAnimationFrame(tick);
  }
  function play() {
    if (rect) return; // 時間軸をこすっている間は再生しない
    if (atEnd()) year = map.start;
    playing = true; last = performance.now(); showButton();
    raf = requestAnimationFrame(tick);
  }
  function stop() {
    if (!playing) return;
    playing = false; cancelAnimationFrame(raf);
    render(); describe(); showButton();
  }
  function jump(y: number) {
    touched = true; stop();
    year = Math.min(map.end,Math.max(map.start,y));
    render(); describe(); showButton();
  }

  function ready(m: TimeMap) {
    map = m; year = from?.year ?? map.start; first = Math.floor(map.start);
    const years = Array.from({length:Math.floor(map.end)-first+1},(_,i) => first+i);
    span = years.length;
    const counts = years.map(y => total(Math.min(map.end,y+.5))), max = Math.max(...counts);
    const bars = counts.map(c => `<i style="--h:${(c/max).toFixed(3)}"></i>`).join("");
    track.querySelectorAll(".time-bars").forEach(b => b.innerHTML = bars);
    const at = (y: number) => (y-first)/span;
    track.querySelector(".era-row")!.innerHTML = ERAS.filter(([,a,b]) => b > map.start && a < map.end).map(([name,a,b]) => {
      const left = Math.max(0,at(a)), right = Math.min(1,at(b));
      return `<b class="era-band" style="left:${left*100}%;width:${(right-left)*100}%"></b><span class="era-name" style="--a:${left}">${name}</span>`;
    }).join("");
    const ticks: number[] = [];
    for (const y of [first,Math.floor(map.end),1950,2000,1975])
      if (y >= first && y <= Math.floor(map.end) && !ticks.some(t => Math.abs(at(t)-at(y)) < .12)) ticks.push(y);
    track.querySelector(".time-ticks")!.innerHTML = ticks.map(y => `<span style="--a:${at(y+.5)}">${y}</span>`).join("");
    track.setAttribute("aria-valuemin",String(first)); track.setAttribute("aria-valuemax",String(Math.floor(map.end)));
    const times = total(map.start)/total(map.end);
    ratio.textContent = times < 1.5 ? "" : first+"年の約"+Math.round(times)+"分の1"; // あまり減っていない県では出さない
    panel.removeAttribute("aria-disabled"); track.removeAttribute("aria-disabled"); button.disabled = false; now.hidden = false;
    host.insertAdjacentHTML("beforeend",`<div class="zoom-tools"><button class="zoom-btn" data-k="1.6" aria-label="拡大">${icon("plus")}</button><button class="zoom-btn" data-k="0.625" aria-label="縮小">${icon("minus")}</button><button class="zoom-btn" data-k="0" aria-label="全体">${icon("fit")}</button></div>`);
    host.querySelectorAll<HTMLButtonElement>(".zoom-btn").forEach(b => b.addEventListener("click",() => map.magnify(Number(b.dataset.k)),{signal}));
    map.canvas.setAttribute("aria-label",mapName(id)+"の地図。左右の矢印で"+(nation ? "県を選択、Enterでその県の地図へ、" : "地名を選択、")+"プラスとマイナスで拡大・縮小、0で全体表示");
    map.canvas.addEventListener("keydown",e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        const code = map.step(e.key === "ArrowRight" ? 1 : -1);
        if (!nation || !code) return;
        chosen = code; info.textContent = mapName("pref-"+code); info.hidden = false;
      } else if (e.key === "Enter" && nation && chosen) {
        e.preventDefault(); openPref(chosen);
      } else if (["+","=","-","0"].includes(e.key)) {
        e.preventDefault();
        map.magnify(e.key === "0" ? 0 : e.key === "-" ? 1/1.6 : 1.6);
      }
    },{signal});
    map.set(year,false); // 途中の年から始めるとき、それまでの合併は光らせない
    render();

    button.addEventListener("click",() => { touched = true; if (playing) stop(); else play(); },{signal});
    let finger = -1;
    track.addEventListener("pointerdown",e => {
      if (rect) return; // 2 本目の指は見ない
      finger = e.pointerId; touched = true; stop(); rect = track.getBoundingClientRect();
      track.setPointerCapture(e.pointerId); track.classList.add("grabbing"); scrub(e);
    },{signal});
    function scrub(e: PointerEvent) {
      if (!rect || e.pointerId !== finger) return;
      pending = Math.min(map.end,Math.max(map.start,first+(e.clientX-rect.left)/rect.width*span));
      frame ||= requestAnimationFrame(() => { frame = 0; year = pending; render(); });
    }
    track.addEventListener("pointermove",scrub,{signal});
    const release = (e: PointerEvent) => {
      if (!rect || e.pointerId !== finger) return;
      rect = null; track.classList.remove("grabbing");
      cancelAnimationFrame(frame); frame = 0; year = pending; render(); describe(); showButton();
    };
    track.addEventListener("pointerup",release,{signal});
    track.addEventListener("pointercancel",release,{signal});
    track.addEventListener("lostpointercapture",release,{signal});
    track.addEventListener("keydown",e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const step = e.shiftKey ? 10 : 1;
      const target = {ArrowLeft:year-step,ArrowDown:year-step,ArrowRight:year+step,ArrowUp:year+step,PageDown:year-10,PageUp:year+10,Home:map.start,End:map.end}[e.key];
      if (target !== undefined) { e.preventDefault(); jump(target); }
      else if (e.key === " ") { e.preventDefault(); touched = true; if (playing) stop(); else play(); }
    },{signal});
    document.addEventListener("visibilitychange",() => { if (document.hidden) stop(); },{signal});
    if ((!from || from.playing) && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const timer = setTimeout(() => { if (!touched && !document.hidden) play(); },900);
      signal.addEventListener("abort",() => clearTimeout(timer));
    }
  }

  const load = host.querySelector<HTMLElement>(".load")!;
  async function run() {
    load.hidden = false; load.innerHTML = `<span>読み込み中…<span aria-hidden="true"></span></span>`;
    const count = load.querySelector("[aria-hidden]")!; // 数が変わるたびに読み上げないよう隠す
    let m: TimeMap;
    try { m = await timeMap(stage,id,signal,onPick,(done,all) => { count.textContent = ` ${done} / ${all}`; }); }
    catch {
      if (signal.aborted) return;
      load.innerHTML = "読み込めませんでした<button>もう一度</button>";
      load.querySelector("button")!.addEventListener("click",restart,{once:true,signal});
      return;
    }
    if (signal.aborted) return;
    load.hidden = true;
    ready(m);
  }
  void run();
  signal.addEventListener("abort",() => { cancelAnimationFrame(raf); cancelAnimationFrame(frame); });
  return () => {
    carry = !location.hash.startsWith("#/time") ? null : shownYear ? {year,playing} : from;
    controller.abort();
  };
}
