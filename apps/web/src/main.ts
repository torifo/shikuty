import "./style.css";
import * as home from "./home.ts";
import * as play from "./play.ts";
import * as look from "./look.ts";
import * as time from "./time.ts";
import * as area from "./area.ts";
import * as rank from "./rank.ts";
import * as quiz from "./quiz.ts";
import { LEGACY_YEAR, latestYear, lookable, mapName, mapTitle, validMap, validYear, yearLabel } from "./maps.ts";
import type { Level } from "./rules.ts";
import { savedLevel } from "./store.ts";

const root = document.querySelector<HTMLElement>("#app")!;
let cleanup: (() => void) | undefined, version = 0, shown = "";
function route() {
  // #/play/<年>/<地図>[/<難易度>]、#/look/<年>/<地図>、#/area/<年>/<地方の番号>、#/quiz/<年>/<地図>（今の年だけ）。年の無い形は 2026 として開く
  const match = /^#\/(play|look|area|quiz)\/(?:(\d{4})\/)?([a-z0-9-]+)(?:\/(easy|normal|hard))?$/.exec(location.hash);
  const ages = /^#\/time(?:\/((?:pref|region)-\d+))?$/.exec(location.hash); // #/time は全国、#/time/<地図> は県と地方
  const year = match?.[2] ?? LEGACY_YEAR;
  const valid = match && (match[1] === "area" ? validYear(year) && /^[1-8]$/.test(match[3]) && !match[4] : match[1] === "quiz" ? year === latestYear() && validMap(year, match[3]) && !match[4] : match[1] === "play" ? validMap(year, match[3]) && !!(match[2] || match[4]) : lookable(year, match[3]) && !match[4]);
  const past = ages && validMap(latestYear(), ages[1] ?? "japan");
  const ranked = /^#\/rank(?:\/(lost))?$/.exec(location.hash); // #/rank は都道府県ランキング、#/rank/lost は 1920年から減った数
  if (!valid && !past && !ranked && location.hash !== "#/") history.replaceState(null,"","#/");
  const kind = valid ? match[1] : past ? "time" : ranked ? "rank" : "home", id = valid ? (match[1] === "area" ? "area-" : "")+match[3] : past ? ages[1] ?? "japan" : "japan";
  const level = valid && kind === "play" ? (match[4] as Level | undefined) ?? savedLevel() ?? "easy" : "easy";
  // 戻ったときも同じ難易度の続きを開くため。
  if (valid && kind === "play" && !match[4]) history.replaceState(history.state,"",location.hash+"/"+level);
  const current = ++version;
  const era = location.hash === shown && document.activeElement?.closest("[data-year]"); // ホームで年を替えただけなら、押した年のボタンに戻す
  shown = location.hash;
  cleanup?.(); cleanup = undefined;
  function render() {
    if (current !== version) return;
    document.documentElement.dataset.screen = kind;
    if (kind === "home") void renew();
    document.title = kind === "time" ? (id === "japan" ? "" : mapName(id)+"の")+"時代を追う | シクティ" : kind === "home" ? "都道府県・市区町村の日本地図パズル（無料・ブラウザ）｜シクティ" : kind === "rank" ? "都道府県ランキング | シクティ" : kind === "quiz" ? quiz.quizName(id)+" | シクティ" : mapTitle(id)+(year !== latestYear() ? "（"+yearLabel(year)+"）" : "")+(kind === "look" ? "の完成した地図" : kind === "area" ? "の制覇" : "")+" | シクティ";
    cleanup = kind === "play" ? play.mount(root,{year,id,level,restart:route}) : kind === "look" ? look.mount(root,{year,id,restart:route}) : kind === "area" ? area.mount(root,{year,id}) : kind === "quiz" ? quiz.mount(root,{year,id}) : kind === "time" ? time.mount(root,{id,restart:route}) : kind === "rank" ? rank.mount(root,{kind:ranked?.[1] === "lost" ? "lost" : "now"}) : home.mount(root,{restart:route});
    if (current > 1) {
      const heading = root.querySelector("h1")!, same = era ? root.querySelector<HTMLElement>('[data-year][aria-pressed="true"]') : null;
      heading.tabIndex = -1; (same ?? heading).focus({preventScroll:true});
    }
    window.scrollTo(0,0);
  }
  if (root.hasChildNodes() && document.startViewTransition) document.startViewTransition(render).ready.catch(() => {}); // 続けて移ると前の切り替えが中断される
  else render();
}
root.addEventListener("click", e => {
  if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a") : null;
  if (!link) return;
  if (link.matches('.home a[href^="#/"],.time-link,.area .go,.rank-list a,.rank-time a')) { // area・rank は、完成したあとに元の画面へ戻すための印
    e.preventDefault();
    history.pushState({fromHome:true,area:link.matches(".go"),rank:link.matches(".rank-list a")}, "", link.hash);
    route();
  } else if (link.matches('.bar .back,.result a[href="#/"]')) {
    e.preventDefault();
    if (history.state?.fromHome || link.matches(".back") && history.length > 1 && document.referrer.startsWith(location.origin+"/pref/")) history.back(); // 都道府県のページから来た人は、そのページへ戻す
    else { history.replaceState(null, "", "#/"); route(); }
  } else if (link.matches(".result .next")) { // 戻ると完成済みの地図が始め直しになるので、履歴を足さずに次へ移る
    e.preventDefault();
    history.replaceState(history.state, "", link.hash);
    route();
  }
});
window.addEventListener("hashchange",route);
// スマホは開きっぱなしのタブを古い版のまま復元する。ホームにいるときに新しい版が出ていたら読み直す
const own = document.querySelector<HTMLScriptElement>("script[type=module][src]")!.src;
async function renew() {
  const home = () => !document.hidden && location.hash === "#/";
  if (!home()) return;
  try {
    const src = /<script type="module"[^>]* src="([^"]+)"/.exec(await (await fetch("/",{cache:"no-store"})).text())?.[1];
    // 読み直しても変わらないときに繰り返さないよう、同じ版への読み直しは 1 回だけ
    if (!src || new URL(src,location.href).href === own || sessionStorage.getItem("shikuty:renewed") === src || !home()) return;
    sessionStorage.setItem("shikuty:renewed",src); location.reload();
  } catch { /* 通信や保存ができないときは今の版のまま */ }
}
document.addEventListener("visibilitychange",renew);
window.addEventListener("pageshow",renew);
route();
