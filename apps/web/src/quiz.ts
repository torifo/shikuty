import { mapName, mapTitle, openMap, pieceName, type Piece } from "./maps.ts";
import { mapView } from "./map-view.ts";
import { quizBest, quizDone, settings } from "./store.ts";
import { arrange, contains, placement, sample, type Point } from "./rules.ts";
import { icon } from "./icons.ts";

export const QUESTIONS = 10;
export const quizName = (id: string) => (id === "japan" ? "都道府県" : mapTitle(id))+"の場所当てクイズ";
// 場所当てクイズ。「松本市はどこ？」に地図を押して答える。地図は完成した形で、名前は答えたあとにだけ出す
export function mount(root: HTMLElement, {year,id}: {year: string; id: string}) {
  const controller = new AbortController(), {signal} = controller;
  root.innerHTML = `<main class="area quiz"><header class="bar"><a class="back" href="#/" aria-label="戻る">${icon("back")}</a><h1>${quizName(id)}</h1><span class="count"></span></header>
    <div class="map-host"></div><section class="pick"><div role="status" aria-live="polite"><h2></h2><p class="stats"></p></div><div class="moves"></div></section></main>`;
  const host = root.querySelector<HTMLElement>(".map-host")!, title = root.querySelector<HTMLElement>(".pick h2")!, note = root.querySelector<HTMLElement>(".pick .stats")!,
    moves = root.querySelector<HTMLElement>(".moves")!, count = root.querySelector<HTMLElement>(".count")!;
  let timer = 0;
  signal.addEventListener("abort",() => clearTimeout(timer),{once:true});
  openMap(host,year,id,signal,data => {
    // 答えたあとは「次へ」に、次の問いでは地図にフォーカスを戻す（はじめは見出しのまま）
    const view = mapView(host,data,"quiz",signal), byId = new Map(data.pieces.map(p => [p.id,p])), order = arrange(data.pieces,"easy");
    view.canvas.setAttribute("aria-label",mapName(id)+"の地図。押して答えます。左右の矢印で場所を選び、Enterで答える、プラスとマイナスで拡大・縮小、0で全体表示");
    let round: Piece[] = [], asked: Piece[] = [], missed: Piece[] = [], at = 0, open = false, fresh = true, active: string | null = null;
    const paint = (marks: Record<string,string>) => { for (const [key,node] of view.nodes) { node.classList.remove("right","wrong","raised"); if (marks[key]) node.classList.add(marks[key]); } };
    function button(text: string, primary: boolean, act: () => void) {
      const b = document.createElement("button");
      b.className = primary ? "button primary" : "button"; b.textContent = text;
      b.addEventListener("click",act,{signal}); moves.append(b);
      return b;
    }
    function begin(pieces: Piece[], first: boolean) { asked = pieces; if (first) round = pieces; missed = []; at = 0; fresh = first; ask(); }
    function ask() {
      const p = asked[at];
      clearTimeout(timer); open = true; active = null; paint({}); view.tell([]);
      count.textContent = `${at+1} / ${asked.length}`;
      title.textContent = `${pieceName(p)}はどこ？`; note.textContent = [p.yomi !== p.name ? p.yomi : "", at ? "" : "地図を押して答えます"].filter(Boolean).join("　");
      moves.replaceChildren(); const from = performance.now(); button("わからない",false,() => { if (performance.now()-from > 400) answer(null); }); // 「次へ」の 2 度押しで答えたことにしない
    }
    // picked は押した所。null は「わからない」
    function answer(picked: Piece | null) {
      if (!open) return;
      const p = asked[at], right = picked === p;
      open = false; active = null;
      if (!right) missed.push(p);
      paint({ ...(picked && !right && {[picked.id]:"wrong"}), [p.id]:"right" }); view.tell(picked && !right ? [p.id,picked.id] : [p.id]); view.reveal(p.center);
      title.textContent = right ? "正解！" : `${pieceName(p)}はここ`;
      note.textContent = right ? `${pieceName(p)}${p.yomi !== p.name ? `（${p.yomi}）` : ""}` : picked ? `押したのは${pieceName(picked)}` : p.yomi;
      moves.replaceChildren();
      const next = () => { if (++at < asked.length) { ask(); view.canvas.focus({preventScroll:true}); } else finish(); };
      navigator.vibrate?.(right ? 12 : 40);
      // 正解は自動で進む。ボタンを出すと、押す直前に次の問いの「わからない」に入れ替わる
      if (right) timer = window.setTimeout(next,1300);
      else button(at+1 < asked.length ? "次へ" : "結果を見る",true,next).focus({preventScroll:true});
    }
    function finish() {
      clearTimeout(timer);
      const score = asked.length-missed.length, best = quizBest(year,id), improved = fresh && quizDone(year,id,score) && best !== null;
      count.textContent = ""; paint(Object.fromEntries(missed.map(p => [p.id,"wrong"]))); view.tell(missed.map(p => p.id));
      title.textContent = missed.length ? `${asked.length} 問中 ${score} 問正解` : "全問正解！";
      note.textContent = [improved ? "自己ベスト更新" : fresh && best !== null ? `自己ベスト ${best} 問` : "", missed.length ? "まちがえた所："+missed.map(pieceName).join("、") : ""].filter(Boolean).join("　");
      moves.replaceChildren();
      const again = missed;
      if (again.length) button(`まちがえた ${again.length} 問をもう一度`,true,() => { begin(sample(again,again.length),false); view.canvas.focus({preventScroll:true}); });
      const rest = data.pieces.filter(p => !round.includes(p)), fair = rest.length >= QUESTIONS;
      button(fair ? `別の ${QUESTIONS} 問` : "もう一度",!again.length,() => { begin(sample(fair ? rest : data.pieces,QUESTIONS),true); view.canvas.focus({preventScroll:true}); });
      const puzzle = document.createElement("a");
      puzzle.className = "button"; puzzle.href = `#/play/${year}/${id}/${settings().level}`; puzzle.textContent = "パズルで組む"; moves.append(puzzle);
      moves.querySelector<HTMLElement>("button")!.focus({preventScroll:true});
    }
    view.canvas.addEventListener("click",e => {
      if (!open) return;
      const r = view.canvas.getBoundingClientRect(), point: Point = [e.clientX-r.left,e.clientY-r.top], p = asked[at], target = view.screen(p.center);
      // 小さい市町村は指では押しにくいので、パズルのタップと同じだけ外れても正解にする
      const near = placement("tap","easy",[target[0]-point[0],target[1]-point[1]],Math.min(p.width,p.height)*view.scale(),contains(p.polygons,view.local(point)),true) === "correct";
      const key = (e.target as Element).closest(".piece")?.getAttribute("data-id");
      if (near) answer(p);
      else if (key) answer(byId.get(key)!);
    },{signal});
    view.canvas.addEventListener("keydown",e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (["+","=","-","0"].includes(e.key)) { e.preventDefault(); view.magnify(e.key === "0" ? 0 : e.key === "-" ? 1/1.6 : 1.6); }
      else if (open && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        const step = e.key === "ArrowRight" ? 1 : order.length-1;
        active = order[active ? (order.indexOf(active)+step)%order.length : 0];
        paint({[active]:"raised"}); view.reveal(byId.get(active)!.center);
      } else if (open && active && e.key === "Enter") { e.preventDefault(); answer(byId.get(active)!); }
    },{signal});
    begin(sample(data.pieces,QUESTIONS),true);
  });
  return () => controller.abort();
}
