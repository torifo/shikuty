import "./style.css";
import * as home from "./home.ts";
import * as play from "./play.ts";
import * as look from "./look.ts";
import { mapName, validMap } from "./maps.ts";
import { levels, type Level } from "./rules.ts";

const root = document.querySelector<HTMLElement>("#app")!;
let cleanup: (() => void) | undefined, version = 0;
function route() {
  const match = /^#\/(play|look)\/([a-z0-9-]+)(?:\/(easy|normal|hard))?$/.exec(location.hash);
  const valid = match && validMap(match[2]) && (match[1] === "play" ? levels.includes(match[3] as Level) : !match[3]);
  if (!valid && location.hash !== "#/") history.replaceState(null,"","#/");
  const kind = valid ? match[1] : "home", id = valid ? match[2] : "japan";
  const level = valid ? match[3] as Level : "easy";
  const current = ++version;
  cleanup?.(); cleanup = undefined;
  function render() {
    if (current !== version) return;
    document.documentElement.dataset.screen = kind;
    document.title = kind === "home" ? "シクティ | 日本地図を、手で覚える市区町村パズル" : mapName(id)+(kind === "look" ? "の完成した地図" : "")+" | シクティ";
    cleanup = kind === "play" ? play.mount(root,{id,level,restart:route}) : kind === "look" ? look.mount(root,{id}) : home.mount(root,{});
    if (current > 1) {
      const heading = root.querySelector("h1")!;
      heading.tabIndex = -1; heading.focus({preventScroll:true});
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
  if (link.matches('.home a[href^="#/"]')) {
    e.preventDefault();
    history.pushState({fromHome:true}, "", link.hash);
    route();
  } else if (link.matches(".bar .back")) {
    e.preventDefault();
    if (history.state?.fromHome) history.back();
    else { history.replaceState(null, "", "#/"); route(); }
  }
});
window.addEventListener("hashchange",route);
route();
