import { cityIds, counts, isCity, isWards, mapName, mapTitle, openMap, prefOf, regionId, validMap, validYear, latestYear, wardIds, yearDate, yearLabel, years } from "./maps.ts";
import { mapView, type MapView } from "./map-view.ts";
import { PREFECTURES } from "./prefectures.ts";
import { REGIONS } from "./regions.ts";
import { best, cleared, mastered, configure, conquest, LIMITS, progress, save, settings, unlocked } from "./store.ts";
import { formatTime, levels, type Level } from "./rules.ts";
import { icon, mark } from "./icons.ts";
import { hasRelief } from "./relief.ts";
import { offerInstall } from "./install.ts";

const scopeNames: Record<string,string> = { japan:"47都道府県", city:"今の市", pref:"市区町村", region:"地方" };
function scopeLabel(scope: string, sizes: number[]) {
  const min = Math.min(...sizes), max = Math.max(...sizes);
  return `<b>${scopeNames[scope]}<i>レベル</i></b><small>${min === max ? min : min+"〜"+max}ピース</small>`;
}
const descriptions = { easy:"中の境界線が見える。置いた場所から方角を教えます", normal:"外側の形だけ。ピースに名前が出ます", hard:"外側の形だけ。ピースの名前も出ません" };
// 制覇で解放される絞り込み。ここは状態を見せるだけで、使うのは遊ぶ画面のトレイ
function rewards() {
  const {forecast,local,left} = unlocked(years());
  return ([[forecast,"天気予報の地域で絞り込む","長野県なら、北部・中部・南部","全国の地図を完成すると使えます"],
    [local,"もっと細かい地域で絞り込む","神奈川県なら、湘南・三浦半島・西湘など",`47都道府県を制覇すると使えます（あと ${left}）`]] as const).map(([open,name,example,condition]) =>
    `<li${open ? ' class="open"' : ""}>${icon(open ? "check" : "lock")}<span>${name}<small>${example}</small><small class="condition">${open ? "県の地図の「すべての地域」から選べます" : condition}</small></span></li>`).join("");
}
function segment(name: string, legend: string, values: string[], labels: string[]) {
  return `<fieldset><legend>${legend}</legend><div class="segment" data-group="${name}" style="--columns:${values.length}">${values.map((v,i) =>
    `<label><input type="radio" name="${name}" value="${v}"><span>${labels[i]}</span></label>`).join("")}</div></fieldset>`;
}
export function mount(root: HTMLElement, {restart}: {restart: () => void}) {
  const controller = new AbortController(), {signal} = controller;
  const s = settings(), year = validYear(s.year) ? s.year : latestYear(), size = counts(year), allYears = years();
  const cities = cityIds(year), done = new Set(cities.filter(key => cleared(year,key) >= 1));
  const maps: Record<string,string[]> = {
    city:cities, japan:validMap(year,"japan") ? ["japan"] : [],
    pref:PREFECTURES.map(p => "pref-"+p.code).filter(key => key in size),
    region:REGIONS.map((_,i) => "region-"+(i+1)).filter(key => key in size)
  };
  const scopes = [cities.length ? "city" : "japan","pref","region"].filter(scope => maps[scope].length);
  const splitByPref = (keys: string[]) => {
    const found = new Map<string,string[]>();
    for (const key of keys) found.set(prefOf(key),[...found.get(prefOf(key)) ?? [],key]);
    return found;
  };
  const byPref = splitByPref(cities), wards = splitByPref(wardIds(year)); // wards は、区の地図がある政令市
  const scopeOf = (key: string) => isWards(key) ? "pref" : key.split("-")[0]; // 政令市の区は「市区町村」の中で選ぶ
  function firstCity(p: string) {
    const keys = byPref.get(p) ?? [];
    return keys.find(key => !done.has(key)) ?? keys[0];
  }
  const savedMap = isCity(s.map) && !cities.length || isWards(s.map) && !(s.map in size) ? prefOf(s.map) : s.map;
  let id = scopes.includes(scopeOf(savedMap)) && validMap(year,savedMap) ? savedMap : firstCity(savedMap) ?? maps[scopes[0]][0];
  let level = s.level, limit = String(s.limit), scope = scopeOf(id);
  let pref = isCity(id) || isWards(id) ? prefOf(id) : scope === "pref" ? id : "pref-"+(scope === "region" ? REGIONS[Number(id.slice(7))-1].prefCodes[0] : "01");
  let region = scope === "region" ? id : regionId(pref.slice(5));
  let city = isCity(id) ? id : firstCity(pref) ?? cities[0];
  const records = new Map(PREFECTURES.map(p => [p.code,mastered(year,p.code)]));
  const { prefectures, regions } = cities.length ? {
    prefectures:maps.pref.filter(key => records.get(key.slice(5))! >= 1).length,
    regions:REGIONS.map((r,i) => {
      const keys = r.prefCodes.flatMap(code => byPref.get("pref-"+code) ?? []);
      const count = keys.filter(key => done.has(key)).length;
      return { id:i+1, name:r.name, count, total:keys.length, conquered:count === keys.length };
    }).filter(r => r.total)
  } : conquest(year);
  root.innerHTML = `<main class="home"><header class="brand">${mark}シクティ</header>
    <h1>日本地図ジグソーパズル</h1>
    <p class="lead">47都道府県や市区町村のピースを地図に置いて組み立てる、無料のパズル。登録なしですぐ遊べます。</p>
    <div class="scope-block">${segment("scope","地図のレベル",scopes,scopes.map(scope => scopeLabel(scope,maps[scope].map(key => size[key]))))}
    ${allYears.length > 1 ? `<div class="eras" role="group" aria-label="年代">${allYears.map(y => `<button class="era" data-year="${y}" aria-pressed="${y === year}">${yearLabel(y)}</button>`).join("")}</div><a class="button time-entry" href="#/time">${icon("play")}時代を追う<small>1920 → ${latestYear()}</small></a>`
      : `<p class="eras"><span class="era now">${yearLabel(year)}</span><span class="era">過去の年代版<small>準備中</small></span></p>`}</div><div class="home-grid">
    <section class="atlas"><div class="home-map map-host"></div><div class="atlas-caption"><strong>制覇</strong>${cities.length ? `<span>今の市 <b>${done.size}</b> / ${cities.length}</span><span>都道府県 <b>${prefectures}</b> / ${maps.pref.length}</span>` : `<span>都道府県 <b>${prefectures}</b> / 47</span><span>地方 <b>${regions.filter(r => r.conquered).length}</b> / 8</span>`}</div><select class="map-select" aria-label="遊ぶ地図"></select><select class="map-select city-select" aria-label="今の市区町村" hidden></select></section>
    <section class="settings">
    ${segment("level","難易度",levels,["EASY","NORMAL","HARD"])}<p class="description"></p>
    ${segment("limit","制限時間",LIMITS.map(String),LIMITS.map(m => m ? m+"分" : "なし"))}
    <div class="launch"><p class="stats"></p><div class="actions"><a class="button primary start"></a><button class="reset">最初から</button></div><div class="more-links"><a class="look-link">完成した地図を見る</a>${year === latestYear() ? `<a class="look-link quiz-link">場所当てクイズ</a>` : ""}</div></div></section></div>
    <section class="conquest"><h2>地方ごとの制覇</h2><ul>${regions.map(r => `<li><a${r.conquered ? ' class="conquered"' : ""} href="#/area/${year}/${r.id}"><span class="region-name">${r.conquered ? icon("check") : ""}${r.name}</span><span class="region-count">${r.count} / ${r.total}</span><span class="region-bar"><i style="width:${100*r.count/r.total}%"></i></span>${icon("next")}</a></li>`).join("")}</ul><a class="button rank-entry" href="#/rank"><span>都道府県ランキング<small>市区町村の数・1920年から減った数</small></span>${icon("arrow")}</a><a class="button rank-entry" href="/pref/"><span>都道府県ごとの市区町村一覧<small>地図・読み方・1950年の市区町村</small></span>${icon("arrow")}</a></section>
    <section class="conquest soon"><h2>制覇で解放</h2><ul>${rewards()}</ul></section>
    <footer>地図：「<a href="https://nlftp.mlit.go.jp/ksj/">国土数値情報（行政区域データ）</a>」（国土交通省、${yearDate(year)}時点）を加工して作成。${hasRelief ? '標高：「<a href="https://maps.gsi.go.jp/development/ichiran.html">地理院タイル</a>（標高タイル（基盤地図情報数値標高モデル））」を加工して作成。' : ""}国道：「<a href="https://github.com/gsi-cyberjapan/optimal_bvmap">国土地理院最適化ベクトルタイル</a>」を加工して作成。市町村の数：<a href="https://www.soumu.go.jp/gapei/gapei2.html">総務省</a>。合併の日付の一部：<a href="https://www.wikidata.org/">Wikidata</a>。地域の分け方：気象庁「<a href="https://www.jma.go.jp/jma/kishou/know/saibun/">全国の細分区域</a>」を加工して作成。一部の小さな島は省いています。</footer></main>`;
  const select = root.querySelector<HTMLSelectElement>(".map-select")!, start = root.querySelector<HTMLAnchorElement>(".start")!;
  const citySelect = root.querySelector<HTMLSelectElement>(".city-select")!;
  let view: MapView | undefined;
  function update() {
    for (const [name, values, value] of [["scope",scopes,scope],["level",levels,level],["limit",LIMITS.map(String),limit]] as const) {
      const group = root.querySelector<HTMLElement>(`[data-group="${name}"]`)!;
      group.style.setProperty("--index", String((values as string[]).indexOf(value)));
      group.querySelector<HTMLInputElement>(`[value="${value}"]`)!.checked = true;
    }
    select.hidden = scope === "japan"; select.replaceChildren();
    const cityWards = scope === "pref" ? wards.get(pref) ?? [] : [];
    citySelect.hidden = scope !== "city" && !cityWards.length; citySelect.replaceChildren();
    citySelect.setAttribute("aria-label",cityWards.length ? "県全体か、政令市の区か" : "今の市区町村");
    if (scope === "region") for (const key of maps.region) select.add(new Option(mapName(key),key));
    if (scope === "pref" || scope === "city") for (const [i,r] of REGIONS.entries()) {
      const group = document.createElement("optgroup"); group.label = mapName("region-"+(i+1));
      for (const code of r.prefCodes) {
        const key = "pref-"+code;
        if (scope === "city" ? byPref.has(key) : key in size) group.append(new Option(mapName(key),key));
      }
      if (group.childElementCount) select.append(group);
    }
    select.value = scope === "region" ? id : pref;
    if (cityWards.length) {
      for (const key of [pref,...cityWards]) citySelect.add(new Option(`${mapName(key)}${isWards(key) ? "の区" : "全体"}（${size[key]}）`,key));
      citySelect.value = id;
    }
    if (scope === "city") {
      for (const key of byPref.get(pref)!) citySelect.add(new Option(`${mapName(key)}（${size[key]}）`,key));
      citySelect.value = id;
    }
    if (view) view.canvas.dataset.scope = scope;
    for (const [code,node] of view?.nodes ?? []) {
      node.setAttribute("class",`piece record-${records.get(code)}`);
      node.classList.toggle("chosen", scope === "japan" || (scope === "region" ? regionId(code) === id : pref === "pref-"+code));
      node.querySelector("title")!.textContent = scope === "region" ? mapName(regionId(code)) : mapName("pref-"+code);
    }
    root.querySelector(".description")!.textContent = (scope === "city" ? "昔の市町村をはめて、今の形にします。" : "")+descriptions[level];
    const saved = progress(year, id, level), record = best(year, id, level);
    root.querySelector(".stats")!.textContent = record !== null ? "自己ベスト "+formatTime(record) : "";
    start.href = "#/play/"+year+"/"+id+"/"+level;
    const rest = saved?.limit && !saved.extra ? "・残り "+formatTime(Math.max(0,saved.limit-Math.floor(saved.seconds))) : "";
    const detail = saved ? `つづき ${saved.placed.length} / ${size[id]}${rest}` : `${level.toUpperCase()}・${size[id]}ピース${limit === "0" ? "" : "・"+limit+"分"}`;
    start.innerHTML = `<span>${mapTitle(id).replace(/地方$/, "")}<small>${detail}</small></span>${icon("arrow")}`;
    root.querySelector<HTMLButtonElement>(".reset")!.hidden = !saved;
    root.querySelector('[data-group="limit"]')!.previousElementSibling!.textContent = saved ? "制限時間（最初から始めるとき）" : "制限時間"; // つづきは、始めたときの制限時間のまま
    root.querySelector<HTMLAnchorElement>(".look-link")!.href = "#/look/"+year+"/"+id;
    root.querySelector<HTMLAnchorElement>(".quiz-link")?.setAttribute("href","#/quiz/"+year+"/"+id);
  }
  function setMap(key: string) {
    if (!(key in size)) return;
    id = key; scope = scopeOf(id);
    if (scope === "city") { city = id; pref = prefOf(id); region = regionId(pref.slice(5)); }
    if (scope === "pref") { pref = isWards(id) ? prefOf(id) : id; region = regionId(pref.slice(5)); }
    if (scope === "region") { region = id; if (regionId(pref.slice(5)) !== region) pref = "pref-"+REGIONS[Number(id.slice(7))-1].prefCodes[0]; }
    configure({map:id,level}); update();
  }
  root.querySelectorAll<HTMLButtonElement>("button.era").forEach(b => b.addEventListener("click", () => {
    if (b.dataset.year === year) return;
    configure({year:b.dataset.year}); restart();
  }, {signal}));
  root.addEventListener("change", e => {
    const el = e.target;
    if (el === select) setMap(scope === "city" ? firstCity(select.value) : select.value);
    if (el === citySelect) setMap(citySelect.value);
    if (!(el instanceof HTMLInputElement)) return;
    if (el.name === "level") { level = el.value as Level; setMap(id); return; }
    if (el.name === "limit") { limit = el.value; configure({limit:Number(limit)}); update(); return; }
    if (el.value === "city") setMap(prefOf(city) === pref ? city : firstCity(pref) ?? cities[0]);
    else {
      const key = el.value === "pref" ? pref : el.value === "region" ? region : "japan";
      setMap(key in size ? key : maps[el.value][0]);
    }
  }, {signal});
  for (const type of ["storage","pageshow"]) window.addEventListener(type, update, {signal}); // 別のタブや「戻る」の前に進めた分を「つづき」に出す
  root.querySelector(".reset")!.addEventListener("click", () => { if (!confirm("途中の記録を消して、最初から始めますか？")) return; save(year,id,level,null); start.click(); }, {signal});
  const host = root.querySelector<HTMLElement>(".home-map")!;
  openMap(host,year,"home",signal,data => {
    view = mapView(host,data,"home",signal);
    view.canvas.addEventListener("click", e => {
      const code = (e.target as Element).closest(".piece")?.getAttribute("data-id");
      if (!code || scope === "japan") return;
      if (scope === "city") {
        const key = firstCity("pref-"+code);
        if (key && pref !== "pref-"+code) setMap(key);
      } else setMap(scope === "pref" ? "pref-"+code : regionId(code));
    }, {signal});
    update();
  });
  update();
  offerInstall(root.querySelector(".home")!,signal);
  return () => controller.abort();
}
