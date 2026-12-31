import { latestYear, mapName, yearLabel } from "./maps.ts";
import { mastered, settings } from "./store.ts";
import { icon } from "./icons.ts";

// 都道府県ランキング。並べた県を押すと、その県の市区町村の地図が始まる（腕前の順位ではない）
export type Kind = "now" | "lost";
const ranking = () => Object.values(import.meta.glob<Record<string,[number,number]>>("./maps/ranking.json", { eager:true, import:"default" }))[0];
const NOTES: Record<Kind,string> = {
  now:"数は遊ぶ地図のピースの数です。政令市は 1 つ、東京の 23 区は 1 区ずつ数え、北海道は北方領土の 6 村を含みます。",
  lost:"1920年の市町村のうち今その都道府県の範囲にあるものの数から、今の数を引いています。合併のほか、分かれたり新しくできたりした分も差し引いた数です。"
};

export function mount(root: HTMLElement, {kind}: {kind: Kind}) {
  const year = latestYear(), {level} = settings(), counts = ranking();
  root.innerHTML = `<main class="rank"><header class="bar"><a class="back" href="#/" aria-label="ホームへ">${icon("back")}</a><h1>都道府県ランキング</h1></header>
    <div class="rank-body"><div class="rank-tabs" role="group" aria-label="並べるもの"><button data-kind="now">市区町村の数</button><button data-kind="lost">1920年から減った数</button></div>
    <p class="rank-lead">押すと、${yearLabel(year)}の地図で遊べます（${level.toUpperCase()}）</p>
    <p class="rank-time"><a href="#/time">1920年からの変化を「時代を追う」で見る</a></p>
    <p class="rank-pages"><a href="/pref/">都道府県ごとの市区町村一覧と読み方を見る</a></p>
    <ol class="rank-list"></ol><p class="rank-note"></p>
    <p class="rank-note">地図：「<a href="https://nlftp.mlit.go.jp/ksj/">国土数値情報（行政区域データ）</a>」（国土交通省）を加工して数えました。</p></div></main>`;
  const list = root.querySelector<HTMLElement>(".rank-list")!;
  function show(next: Kind) {
    kind = next;
    for (const b of root.querySelectorAll<HTMLButtonElement>(".rank-tabs button")) b.setAttribute("aria-pressed",String(b.dataset.kind === kind));
    root.querySelector<HTMLElement>(".rank-time")!.hidden = kind !== "lost";
    root.querySelector(".rank-note")!.textContent = NOTES[kind];
    const value = (code: string) => kind === "now" ? counts[code][1] : counts[code][0]-counts[code][1];
    const codes = Object.keys(counts).sort((a,b) => value(b)-value(a) || a.localeCompare(b)), top = Math.max(1,value(codes[0]));
    list.innerHTML = codes.map(code => {
      const v = value(code), [then,now] = counts[code];
      const done = mastered(year,code) > 0 ? `<small class="rank-done">${icon("check")}制覇</small>` : "";
      return `<li><a href="#/play/${year}/pref-${code}/${level}"><span class="rank-no">${codes.findIndex(c => value(c) === v)+1}</span>
        <span class="rank-name">${mapName("pref-"+code)}${done}</span>
        <span class="rank-value">${kind === "now" ? v : `${v} 減<small>${then} → ${now}</small>`}</span>
        <span class="rank-bar"><i style="width:${(100*v/top).toFixed(1)}%"></i></span>${icon("arrow")}</a></li>`;
    }).join("");
  }
  show(kind);
  root.querySelector(".rank-tabs")!.addEventListener("click",e => {
    const b = e.target instanceof Element ? e.target.closest<HTMLButtonElement>("button") : null;
    if (!b) return;
    show(b.dataset.kind as Kind);
    history.replaceState(history.state,"",kind === "lost" ? "#/rank/lost" : "#/rank"); // 遊んで戻ったときに同じ並びを見せる
  });
  return () => {};
}
