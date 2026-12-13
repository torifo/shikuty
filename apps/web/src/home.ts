import { counts, mapName, openMap, regionId, validMap, validYear, latestYear, yearDate, yearLabel, years } from "./maps.ts";
import { mapView, type MapView } from "./map-view.ts";
import { PREFECTURES } from "./prefectures.ts";
import { REGIONS } from "./regions.ts";
import { best, cleared, configure, conquest, progress, save, settings } from "./store.ts";
import { formatTime, levels, type Level } from "./rules.ts";
import { icon } from "./icons.ts";
import { hasRelief } from "./relief.ts";

const scopes = ["japan","pref","region"];
const scopeLabels = (year: string) => scopes.map((scope,i) => {
  const sizes = Object.entries(counts(year)).filter(([id]) => id.split("-")[0] === scope).map(([,size]) => size);
  const min = Math.min(...sizes), max = Math.max(...sizes);
  return `<b>${["47都道府県","市区町村","地方"][i]}<i>レベル</i></b><small>${min === max ? min : min+"〜"+max}ピース</small>`;
});
const descriptions = { easy:"中の境界線が見える。置いた場所から方角を教えます", normal:"外側の形だけ。ピースの名前は出ます", hard:"外側の形だけ。ピースの名前も出ません" };
function segment(name: string, legend: string, values: string[], labels: string[]) {
  return `<fieldset><legend>${legend}</legend><div class="segment" data-group="${name}">${values.map((v,i) =>
    `<label><input type="radio" name="${name}" value="${v}"><span>${labels[i]}</span></label>`).join("")}</div></fieldset>`;
}
export function mount(root: HTMLElement, {restart}: {restart: () => void}) {
  const controller = new AbortController(), {signal} = controller;
  const s = settings(), year = validYear(s.year) ? s.year : latestYear(), size = counts(year), allYears = years();
  let id = validMap(year,s.map) ? s.map : "japan", level = s.level, scope = id.split("-")[0];
  let pref = scope === "pref" ? id : "pref-"+(scope === "region" ? REGIONS[Number(id.slice(7))-1].prefCodes[0] : "01");
  let region = scope === "region" ? id : regionId(pref.slice(5));
  const records = new Map(PREFECTURES.map(p => [p.code,cleared(year,"pref-"+p.code)]));
  const { prefectures, regions } = conquest(year);
  root.innerHTML = `<main class="home"><header class="brand">${icon("map")}シクティ</header>
    <h1>日本地図ジグソーパズル</h1>
    <div class="scope-block">${segment("scope","地図のレベル",scopes,scopeLabels(year))}
    ${allYears.length > 1 ? `<div class="eras" role="group" aria-label="年代">${allYears.map(y => `<button class="era" data-year="${y}" aria-pressed="${y === year}">${yearLabel(y)}</button>`).join("")}</div>`
      : `<p class="eras"><span class="era now">${yearLabel(year)}</span><span class="era">過去の年代版<small>準備中</small></span></p>`}</div><div class="home-grid">
    <section class="atlas"><div class="home-map map-host"></div><div class="atlas-caption"><strong>制覇</strong><span>都道府県 <b>${prefectures}</b> / 47</span><span>地方 <b>${regions.filter(r => r.conquered).length}</b> / 8</span></div><select class="map-select" aria-label="遊ぶ地図"></select></section>
    <section class="settings">
    ${segment("level","難易度",levels,["簡単","普通","難しい"])}<p class="description"></p>
    <div class="launch"><p class="stats"></p><div class="actions"><a class="button primary start"></a><button class="reset">最初から</button></div><a class="look-link">完成した地図を見る</a></div></section></div>
    <section class="conquest"><h2>地方ごとの制覇</h2><ul>${regions.map(r => `<li${r.conquered ? ' class="conquered"' : ""}><span class="region-name">${r.conquered ? icon("check") : ""}${r.name}</span><span class="region-count">${r.count} / ${r.total}</span><span class="region-bar"><i style="width:${100*r.count/r.total}%"></i></span></li>`).join("")}</ul></section>
    <footer>地図：「<a href="https://nlftp.mlit.go.jp/ksj/">国土数値情報（行政区域データ）</a>」（国土交通省、${yearDate(year)}時点）を加工して作成。${hasRelief(year) ? '標高：「<a href="https://maps.gsi.go.jp/development/ichiran.html">地理院タイル</a>（標高タイル（基盤地図情報数値標高モデル））」を加工して作成。' : ""}離島は別枠に移し、一部の小さな島は省いています。</footer></main>`;
  const select = root.querySelector<HTMLSelectElement>(".map-select")!, start = root.querySelector<HTMLAnchorElement>(".start")!;
  let view: MapView | undefined;
  function update() {
    for (const [name, values, value] of [["scope",scopes,scope],["level",levels,level]] as const) {
      const group = root.querySelector<HTMLElement>(`[data-group="${name}"]`)!;
      group.style.setProperty("--index", String((values as string[]).indexOf(value)));
      group.querySelector<HTMLInputElement>(`[value="${value}"]`)!.checked = true;
    }
    select.hidden = scope === "japan"; select.replaceChildren();
    if (scope === "region") REGIONS.forEach((_,i) => { const key = "region-"+(i+1); select.add(new Option(mapName(key),key)); });
    if (scope === "pref") for (const [i,r] of REGIONS.entries()) {
      const group = document.createElement("optgroup"); group.label = mapName("region-"+(i+1));
      for (const code of r.prefCodes) group.append(new Option(mapName("pref-"+code),"pref-"+code));
      select.append(group);
    }
    select.value = id;
    if (view) view.canvas.dataset.scope = scope;
    for (const [code,node] of view?.nodes ?? []) {
      node.setAttribute("class",`piece record-${records.get(code)}`);
      node.classList.toggle("chosen", scope === "japan" || (scope === "pref" ? id === "pref-"+code : regionId(code) === id));
      node.querySelector("title")!.textContent = scope === "region" ? mapName(regionId(code)) : mapName("pref-"+code);
    }
    root.querySelector(".description")!.textContent = descriptions[level];
    const saved = progress(year, id, level), record = best(year, id, level);
    root.querySelector(".stats")!.textContent = record !== null ? "自己ベスト "+formatTime(record) : "";
    start.href = "#/play/"+year+"/"+id+"/"+level;
    const detail = saved ? `つづき ${saved.placed.length} / ${size[id]}` : `${size[id]}ピース`;
    start.innerHTML = `<span>${mapName(id).replace(/地方$/, "")}<small>${detail}</small></span>${icon("arrow")}`;
    root.querySelector<HTMLButtonElement>(".reset")!.hidden = !saved;
    root.querySelector<HTMLAnchorElement>(".look-link")!.href = "#/look/"+year+"/"+id;
  }
  function setMap(key: string) {
    id = key;
    if (scope === "pref") { pref = id; region = regionId(id.slice(5)); }
    if (scope === "region") { region = id; if (regionId(pref.slice(5)) !== region) pref = "pref-"+REGIONS[Number(id.slice(7))-1].prefCodes[0]; }
    configure({map:id,level}); update();
  }
  root.querySelectorAll<HTMLButtonElement>("button.era").forEach(b => b.addEventListener("click", () => {
    if (b.dataset.year === year) return;
    configure({year:b.dataset.year}); restart();
  }, {signal}));
  root.addEventListener("change", e => {
    const el = e.target;
    if (el === select) setMap(select.value);
    if (!(el instanceof HTMLInputElement)) return;
    if (el.name === "level") level = el.value as Level;
    else scope = el.value;
    setMap(scope === "pref" ? pref : scope === "region" ? region : "japan");
  }, {signal});
  root.querySelector(".reset")!.addEventListener("click", () => { save(year,id,level,null); start.click(); }, {signal});
  const host = root.querySelector<HTMLElement>(".home-map")!;
  openMap(host,year,"japan",signal,data => {
    view = mapView(host,data,"home",signal);
    view.canvas.addEventListener("click", e => {
      const code = (e.target as Element).closest(".piece")?.getAttribute("data-id");
      if (code && scope !== "japan") setMap(scope === "pref" ? "pref-"+code : regionId(code));
    }, {signal});
    update();
  });
  update();
  return () => controller.abort();
}
