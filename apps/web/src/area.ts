import { cityIds, counts, mapName, openMap } from "./maps.ts";
import { mapView } from "./map-view.ts";
import { REGIONS } from "./regions.ts";
import { best, cleared, progress, settings } from "./store.ts";
import { formatTime, levels } from "./rules.ts";
import { icon } from "./icons.ts";

// 地方の制覇の地図。制覇した県には地形が出て、まだの県は紙の色。県を選んで、そのまま始められる
export function mount(root: HTMLElement, {year,id}: {year: string; id: string}) {
  const controller = new AbortController(), {signal} = controller;
  const name = mapName(id), {level,kana} = settings(), size = counts(year), cities = cityIds(year), whole = id.replace("area","region");
  const wholeDone = cleared(year,whole) > 0; // 地方の地図を完成したら、その地方の県は全部制覇（store.ts の conquest と同じ）
  const prefs = new Map(REGIONS[Number(id.slice(5))-1].prefCodes.map(code => {
    // 昔の年は、その県の「今の市」を全部組んだら制覇
    const goals = cities.length ? cities.filter(key => key.startsWith("city-"+code)) : ["pref-"+code];
    const left = goals.filter(key => !cleared(year,key)), going = goals.find(key => progress(year,key,level));
    return [code,{ code, goals, done:goals.length-left.length, going:!!going, next:going ?? left[0] ?? goals[0], conquered:goals.length > 0 && (wholeDone || !left.length) }];
  }));
  const all = [...prefs.values()].filter(p => p.goals.length);
  const total = cities.length ? all.reduce((n,p) => n+p.goals.length,0) : all.length;
  const count = cities.length ? all.reduce((n,p) => n+p.done,0) : all.filter(p => p.conquered).length;
  root.innerHTML = `<main class="area"><header class="bar"><a class="back" href="#/" aria-label="ホームへ">${icon("back")}</a><h1>${name}</h1><span class="count">制覇 ${count} / ${total}</span></header>
    <div class="map-host"></div><section class="pick"><div aria-live="polite"><h2></h2><p class="stats"></p></div><a class="button primary go"></a>${whole in size && prefs.size > 1 ? `<a class="button go" href="#/play/${year}/${whole}/${level}"><span>地方まるごと<small>${size[whole]}ピース</small></span></a>` : ""}</section></main>`;
  const pick = root.querySelector<HTMLElement>(".pick")!, start = pick.querySelector<HTMLAnchorElement>(".primary")!;
  let active = "", raise = (_code: string) => {};
  function choose(code: string) {
    const p = prefs.get(code);
    if (!p?.goals.length) return;
    active = code; raise(code);
    const saved = progress(year,p.next,level), highest = cleared(year,p.next);
    pick.querySelector("h2")!.textContent = mapName("pref-"+code);
    pick.querySelector(".stats")!.textContent = [p.conquered ? "制覇" : "", cities.length ? `今の市 ${p.done} / ${p.goals.length}`
      : saved ? `つづき ${saved.placed.length} / ${size[p.next]}` : highest ? `自己ベスト ${formatTime(best(year,p.next,levels[highest-1])!)}` : p.conquered ? "" : "まだ"].filter(Boolean).join("　");
    start.href = `#/play/${year}/${p.next}/${level}`;
    start.innerHTML = `<span>${cities.length ? mapName(p.next)+"を" : ""}${saved ? "つづきから" : highest ? "もう一度" : "はじめる"}<small>${level.toUpperCase()}・${size[p.next]}ピース</small></span>${icon("arrow")}`;
  }
  // はじめは、途中の県 → まだの県 の順に選んでおく
  choose((all.find(p => p.going) ?? all.find(p => !p.conquered) ?? all[0]).code);
  const host = root.querySelector<HTMLElement>(".map-host")!;
  openMap(host,year,id,signal,data => {
    for (const p of data.pieces) if (prefs.get(p.id)?.conquered) { p.name = "✓ "+p.name; p.yomi = "✓ "+p.yomi; }
    const view = mapView(host,data,"look",signal), order = data.pieces.map(p => p.id).filter(code => prefs.get(code)?.goals.length);
    for (const [code,node] of view.nodes) node.classList.toggle("yet",!prefs.get(code)?.conquered);
    view.setKana(kana);
    view.canvas.setAttribute("aria-label",name+"の制覇の地図。左右の矢印で県を選択、Enterで始める、プラスとマイナスで拡大・縮小、0で全体表示");
    raise = code => {
      for (const node of view.nodes.values()) node.classList.remove("raised");
      const node = view.nodes.get(code)!;
      node.parentElement!.append(node); node.classList.add("raised");
    };
    raise(active);
    view.canvas.addEventListener("click",e => { const code = (e.target as Element).closest(".piece")?.getAttribute("data-id"); if (code) choose(code); },{signal});
    view.canvas.addEventListener("keydown",e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        choose(order[(order.indexOf(active)+(e.key === "ArrowRight" ? 1 : order.length-1))%order.length]);
        view.reveal(data.pieces.find(p => p.id === active)!.center);
      } else if (e.key === "Enter") start.click();
      else if (["+","=","-","0"].includes(e.key)) { e.preventDefault(); view.magnify(e.key === "0" ? 0 : e.key === "-" ? 1/1.6 : 1.6); }
    },{signal});
  });
  return () => controller.abort();
}
