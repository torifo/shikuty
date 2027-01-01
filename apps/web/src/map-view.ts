import { select, zoom, zoomIdentity, type ZoomTransform, type D3ZoomEvent, dragEnable } from "d3";
import { icon } from "./icons.ts";
import { pieceName, prefNote, type MapData, type Piece } from "./maps.ts";
import { showRelief } from "./relief.ts";
import { showRoads } from "./roads.ts";
import { chooseLabelBoxes, clearFit, milliseconds, type LabelBox, type Level, type Point } from "./rules.ts";

function svg<K extends keyof SVGElementTagNameMap>(tag: K, parent: Element, attrs: Record<string, string | number> = {}) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, val] of Object.entries(attrs)) el.setAttribute(key, String(val));
  parent.append(el);
  return el;
}
export function mapView(host: HTMLElement, data: MapData, mode: "home" | "play" | "look" | "quiz", signal: AbortSignal, level?: Level) {
  const canvas = svg("svg", host, { class: "map-svg", role: mode === "home" ? "img" : "application",
    "aria-label": mode === "play" ? "地図。矢印で移動、Enterで置く、Escapeでトレイへ" : "選択地図", tabindex: mode === "home" ? -1 : 0 });
  const world = svg("g", canvas);
  svg("path", world, { d: data.context, class: "context" });
  for (const { box: [x,y,width,height] } of data.insets) svg("rect", world, { x,y,width,height, class: "inset" });
  for (const cls of ["shadow wide","shadow middle","shadow narrow","plate"]) svg("path", world, { class: cls, d: data.plate });
  // 地形は 1 枚だけ敷き、まだ置いていない所に紙の色のふたをする（ピースごとに絵を貼ると拡大縮小が重い）
  const ground = svg("g", world, { "clip-path": "url(#land)" }), roads = svg("g", world, { class: "roads"+(data.id.startsWith("region-") ? " many" : ""), "clip-path": "url(#land)" }), covers = svg("g", world, { class: "covers", "clip-path": "url(#land)" }), coverOf = new Map<string, SVGPathElement>();
  if (mode !== "home") {
    svg("path", svg("clipPath", canvas, { id: "land" }), { d: data.plate });
    showRelief(data, ground, signal);
    if (level !== "hard") void showRoads(data, roads, signal); // HARD は、道も手がかりになるので完成してから出す
  }
  // 遊んでいる間は、置いたピースの範囲が湖の上でも分かるようピースの下に、ほかは 1 つの水面に見えるよう上に描く
  const lake = svg("path", world, { class: "lake", d: data.lakes });
  svg("path", world, { class: "coast", d: data.plate });
  if (level === "easy") svg("path", world, { class: "slots", d: data.slots });
  const shapes = svg("g", world), borders = svg("path", world, { class: "borders", d: data.borders });
  if (mode !== "play") world.append(lake);
  if (mode === "play" && level !== "easy") borders.style.display = "none"; // 置く前の手がかりになるので、完成してから出す
  const labels = svg("g", canvas, { class: "labels" });
  // 置きっぱなしのピースは地名より上、ヒントより下。地名は world の外なので、同じ変形を持つ別の g に載せる
  const over = svg("g", canvas);
  const looseLayer = svg("g", over, { class: "loose-layer" });
  const zoneLayer = svg("g", over, { class: "zone-layer" }); // トレイで選んだ地域の囲み。ヒントより下
  const hintLayer = svg("g", over, { class: "hint-layer" });
  // 置きっぱなしのピースの名前はピースより上に出す
  const looseLabels = svg("g", canvas, { class: "labels" });
  function label(name: string, yomi: string, cls: string, parent: Element = labels) {
    const el = svg("text", parent, { class:cls, "text-anchor":"middle", dy:".35em" });
    return { name, yomi, el, bounds: new DOMRect() };
  }
  type Label = ReturnType<typeof label>;
  const looseNodes = new Map<string, SVGGElement>(), looseTexts = new Map<string, { text: Label; p: Piece; at: Point }>();
  const everyLabel = () => [...allLabels, ...[...looseTexts.values()].map(l => l.text)];
  interface Candidate extends LabelBox { label: Label; x: number; y: number }
  const nodes = new Map<string, SVGGElement>(), texts = new Map<string, Label>();
  const placed = new Set<string>();
  const showNames = mode !== "home";
  for (const p of data.pieces) {
    const g = svg("g", shapes, { class: `piece c${p.c}`, "data-id": p.id });
    svg("path", g, { class: "piece-fill", d: p.d });
    if (mode === "home") svg("title", g).textContent = p.name;
    if (mode === "play") { g.style.display = "none"; coverOf.set(p.id, svg("path", covers, { d: p.d })); }
    else if (mode === "look") {
      placed.add(p.id);
      g.setAttribute("role","img"); g.setAttribute("aria-label",pieceName(p));
    }
    else if (mode === "quiz") g.setAttribute("aria-hidden","true"); // 名前は答えたあとに画面の文で出す
    nodes.set(p.id, g);
    if (showNames) texts.set(p.id,label(p.name,p.yomi,"piece-label"));
  }
  const byId = new Map(data.pieces.map(p => [p.id,p]));
  const groups = (showNames ? data.groups : []).map(({name,yomi,ids}) => {
    const members = ids.map(id => byId.get(id)!);
    const area = members.reduce((sum,p) => sum+p.area,0);
    const cx = members.reduce((sum,p) => sum+p.center[0]*p.area,0)/area;
    const cy = members.reduce((sum,p) => sum+p.center[1]*p.area,0)/area;
    const distance = (p: Piece) => Math.hypot(p.center[0]-cx,p.center[1]-cy);
    members.sort((a,b) => distance(a)-distance(b));
    return { ids, text:label(name,yomi,"group-label"), points:members.flatMap(p => p.labelPoints) };
  });
  const allLabels = [...texts.values(), ...groups.map(g => g.text)];
  const ordered = showNames ? [...data.pieces].sort((a,b) => b.area-a.area) : [];
  let width = 1, height = 1, fit = 1, ox = 0, oy = 0, transform = zoomIdentity, kana = false;
  const [fx,fy,fw,fh] = data.frame, [vw,vh] = data.view;
  const smallest = Math.min(...data.pieces.map(p => Math.min(p.width,p.height)));
  let least = 1, floor = 1, most = 16, overview = zoomIdentity, wide = zoomIdentity;
  let hintTimer = 0, mousePan = false;
  const scale = () => fit * transform.k;
  const screen = ([x,y]: Point): Point => transform.apply([ox + x * fit, oy + y * fit]);
  const local = (p: Point): Point => {
    const [x,y] = transform.invert(p);
    return [(x - ox) / fit, (y - oy) / fit];
  };
  function measureLabels() {
    for (const text of everyLabel()) text.el.textContent = kana ? text.yomi : text.name;
    for (const text of everyLabel()) text.bounds = text.el.getBBox();
  }
  function candidate(label: Label, [x,y]: Point): Candidate {
    const b = label.bounds;
    // Include the white outline on all four sides.
    return { label,x,y,left:x+b.x-2,top:y+b.y-2,right:x+b.x+b.width+2,bottom:y+b.y+b.height+2 };
  }
  // 名前を中に書いても形が見える広さがあるか
  const roomy = (p: Piece, b: { width: number; height: number }) => p.width*scale() >= b.width*.9 && p.area*scale()**2 >= b.width*b.height*3;
  const onScreen = (b: LabelBox) => b.left >= 0 && b.top >= 0 && b.right <= width && b.bottom <= height;
  let pulledBack = true, united = false;
  function labelLayout() {
    const s = scale();
    const names: Candidate[][] = [];
    function add(text: Label, points: Point[], extra: Point[] = []) {
      const options = [...extra, ...points.map(screen)].map(q => candidate(text,q)).filter(onScreen);
      if (options.length) names.push(options);
    }
    // 置きっぱなしの名前を先に選ばせ、重なった地名のほうを隠す
    for (const [id,{text,p,at}] of looseTexts) {
      if (looseNodes.get(id)?.classList.contains("held")) continue;
      const shift = ([x,y]: Point): Point => [x+at[0]-p.center[0], y+at[1]-p.center[1]];
      const b = text.bounds, x = screen(at)[0], top = screen(shift([0,p.top]))[1], bottom = screen(shift([0,p.top+p.height]))[1];
      // 名前より小さいピースは、形が隠れないよう外側を先に試す
      const inside = p.labelPoints.map(point => screen(shift(point))), outside: Point[] = [[x,top-4-b.y-b.height],[x,bottom+4-b.y]];
      add(text, [], roomy(p,b) ? [...inside,...outside] : [...outside,...inside]);
    }
    if (united) {
      for (const g of groups) add(g.text,g.points);
    } else {
      const grouped = new Set<string>();
      if (groups.length) {
        const fitCount = ordered.filter(p => texts.get(p.id)!.bounds.width <= p.width*s).length;
        pulledBack = fitCount < ordered.length*(pulledBack ? .5 : .4);
        for (const g of groups) {
          if (!pulledBack || !g.ids.every(id => placed.has(id))) continue;
          add(g.text,g.points);
          for (const id of g.ids) grouped.add(id);
        }
      }
      for (const p of ordered) {
        if (!placed.has(p.id) || grouped.has(p.id)) continue;
        const text = texts.get(p.id)!, b = text.bounds;
        // クイズの答えは必ず名前を出す。広くない所は形を隠さないよう外側に、もう片方の答えにも重ならない側を先に試して置く
        if (mode === "quiz") {
          const [x,top] = screen([p.center[0],p.top]), bottom = top+p.height*s, y = screen(p.center)[1]-b.y-b.height/2, side = (p.width*s+b.width)/2+6;
          const outside: Point[] = [[x,top-4-b.y-b.height],[x,bottom+4-b.y],[x+side,y],[x-side,y]];
          const others = ordered.filter(q => q !== p && placed.has(q.id)).map(q => [...screen([q.center[0]-q.width/2,q.top]),q.width*s,q.height*s]);
          const covers = (q: Point) => { const c = candidate(text,q); return others.some(([l,t,w,h]) => c.left < l+w && c.right > l && c.top < t+h && c.bottom > t); };
          const fits = roomy(p,b);
          add(text,fits ? p.labelPoints : [],fits ? [] : [...outside.filter(q => !covers(q)),...outside.filter(covers)]);
        } else if (text.bounds.width <= p.width*s*1.8 && 13 <= p.height*s*1.6) add(text,p.labelPoints);
      }
    }
    const visible = new Set<Label>();
    for (const {label,x,y} of chooseLabelBoxes(names)) {
      visible.add(label);
      label.el.setAttribute("transform",`translate(${x} ${y})`);
    }
    for (const label of everyLabel()) label.el.style.visibility = visible.has(label) ? "" : "hidden";
  }
  measureLabels();
  let onViewChange: (() => void) | undefined;
  function draw(t: ZoomTransform) {
    transform = t;
    const s = scale(), [x,y] = screen([0,0]);
    for (const g of [world, over]) {
      g.style.setProperty("--k", String(Math.max(.35, Math.min(1, s/.7))));
      g.setAttribute("transform", `translate(${x} ${y}) scale(${s})`);
    }
    over.style.setProperty("--px", String(1/s));
    hintLayer.querySelector(".rings")?.setAttribute("transform", `scale(${1/s})`);
    labelLayout();
    onViewChange?.();
  }
  const hintDuration = milliseconds(getComputedStyle(host).getPropertyValue("--hint-duration"));
  const surface = select(canvas);
  const behavior = zoom<SVGSVGElement, unknown>().clickDistance(4).extent((): [Point,Point] => [[0,0],[width,height]])
    .filter((e: any) => (!e.ctrlKey || e.type === "wheel") && !e.button
      && !(e.target instanceof Element && e.target.closest(".loose") && (e.type === "mousedown" || (e.type === "touchstart" && e.touches.length < 2))))
    .on("start", (e: D3ZoomEvent<SVGSVGElement, unknown>) => { mousePan = e.sourceEvent?.type === "mousedown"; })
    .on("zoom", (e: D3ZoomEvent<SVGSVGElement, unknown>) => draw(e.transform))
    .on("end", () => { mousePan = false; });
  const constrain = behavior.constrain();
  behavior.constrain((t,_extent,bounds) => {
    if (![t.x,t.y,t.k].every(Number.isFinite) || t.k < floor || t.k > most) return transform;
    if (t.k === least) return overview; // 全体の大きさでは、必ず全体が入る位置にそろえる
    if (t.k === floor) return wide;
    return constrain(t, [[0,0],[width,height]], bounds);
  });
  if (mode !== "home") surface.call(behavior).on("dblclick.zoom", null);
  function centered(k: number, [x,y]: Point) {
    return zoomIdentity.translate(width/2,height/2).scale(k).translate(-ox-x*fit,-oy-y*fit);
  }
  function centerOn(k: number, p: Point) {
    const next = centered(Math.max(least,Math.min(most,k)),p);
    surface.call(behavior.transform, behavior.constrain()(next, [[0,0],[width,height]], behavior.translateExtent()));
  }
  const at = (t: ZoomTransform) => Math.abs(transform.k-t.k)<1e-9 && Math.abs(transform.x-t.x)<1e-6 && Math.abs(transform.y-t.y)<1e-6;
  // 地図を押して答える画面で、地図に重なるボタンの場所（左・上・右・下）
  function buttons() {
    if (mode !== "play" && mode !== "quiz") return [];
    const at = canvas.getBoundingClientRect();
    return [...host.querySelectorAll<HTMLElement>(".map-tools button,.zoom-btn")].filter(e => e.offsetParent).map(e => e.getBoundingClientRect()).map(b => [b.left-at.left,b.top-at.top,b.right-at.left,b.bottom-at.top]);
  }
  function resize() {
    const initial = at(zoomIdentity), full = at(overview), middle = local([width/2,height/2]);
    width = Math.max(1,canvas.clientWidth); height = Math.max(1,canvas.clientHeight);
    const margin = mode === "home" ? .86 : .84;
    const boxes = buttons(), inside = data.pieces.map(p => p.center).filter(([x,y]) => x >= fx && x <= fx+fw && y >= fy && y <= fy+fh); // 枠の外の離島は「全体」で置く
    ({fit,ox,oy} = clearFit(inside,data.frame,[width,height],margin,boxes));
    const whole = clearFit(data.pieces.map(p => p.center),[0,0,vw,vh],[width,height],margin,boxes);
    least = Math.min(1,whole.fit/fit);
    most = Math.max(16,32/(fit*smallest));
    overview = least < 1 ? zoomIdentity.translate(whole.ox-least*ox,whole.oy-least*oy).scale(least) : zoomIdentity;
    floor = mode === "play" ? least/2 : least; // 遊ぶ画面は、地図の外の机にもピースを置けるよう全体の半分まで引ける
    wide = mode !== "play" ? overview : floor < 1 ? centered(floor,[vw/2,vh/2]) : zoomIdentity;
    const [x0,y0] = wide.invert([0,0]), [x1,y1] = wide.invert([width,height]);
    behavior.scaleExtent([floor,most]).translateExtent([[Math.min(0,x0),Math.min(0,y0)],[Math.max(width,x1),Math.max(height,y1)]]);
    if (initial || full) surface.call(behavior.transform, initial ? zoomIdentity : overview);
    else centerOn(transform.k,middle);
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  function fontsLoaded() {
    measureLabels(); labelLayout();
  }
  void document.fonts.ready.then(() => {
    if (signal.aborted) return;
    fontsLoaded();
    document.fonts.addEventListener("loadingdone", fontsLoaded, {signal});
  });
  function magnify(factor: number, around?: Point) {
    if (!factor) surface.call(behavior.transform, at(overview) ? zoomIdentity : overview);
    else surface.call(behavior.scaleBy, factor, around);
  }
  if (mode !== "home") {
    const controls = document.createElement("div");
    controls.className = "zoom-tools";
    for (const [label, glyph, factor] of [["拡大","plus",1.6],["縮小","minus",1/1.6],["全体","fit",0]] as const) {
      const button = document.createElement("button");
      button.className = "zoom-btn"; button.innerHTML = icon(glyph); button.title = label; button.setAttribute("aria-label", label);
      button.addEventListener("click", () => magnify(factor), {signal}); controls.append(button);
    }
    host.append(controls);
  }
  function show(p: Piece, from?: Point) {
    placed.add(p.id);
    const node = nodes.get(p.id)!;
    node.style.display = ""; coverOf.get(p.id)?.remove();
    if (from) {
      node.style.setProperty("--dx", (from[0]-p.center[0])+"px");
      node.style.setProperty("--dy", (from[1]-p.center[1])+"px");
      node.classList.add("arrived");
    }
  }
  function setLoose(p: Piece, [x,y]: Point, layout = true) {
    let g = looseNodes.get(p.id);
    if (!g) {
      g = svg("g", looseLayer, { class: `loose c${p.c}`, "data-id": p.id });
      for (const cls of ["loose-shadow","piece-fill","loose-hit"]) svg("path", g, { class: cls, d: p.d });
      looseNodes.set(p.id, g);
    } else looseLayer.append(g);
    g.setAttribute("transform", `translate(${x-p.center[0]} ${y-p.center[1]})`);
    if (level !== "hard") {
      let entry = looseTexts.get(p.id);
      if (!entry) {
        const note = prefNote(p,data.id,level), [name,yomi] = [p.name,p.yomi].map(n => note ? note+" "+n : n);
        const text = label(name,yomi,"piece-label",looseLabels);
        text.el.textContent = kana ? yomi : name; text.bounds = text.el.getBBox();
        looseTexts.set(p.id, entry = { text, p, at:[x,y] });
      }
      entry.at = [x,y];
    }
    if (layout) labelLayout();
  }
  function dropLoose(id: string) {
    looseNodes.get(id)?.remove(); looseNodes.delete(id);
    looseTexts.get(id)?.text.el.remove(); looseTexts.delete(id); labelLayout();
  }
  function clearHint() { window.clearTimeout(hintTimer); hintLayer.replaceChildren(); }
  // 下のボタンの列の上端（地図の中の縦の位置）。道具が 2 段になっても、その上に寄せる
  function room() {
    const tops = [...host.querySelectorAll<HTMLElement>(".map-tools button,.zoom-btn")].filter(e => e.offsetParent && !e.hidden).map(e => e.getBoundingClientRect().top);
    return tops.length ? Math.min(...tops) - canvas.getBoundingClientRect().top - 8 : height - 66;
  }
  function hint(p: Piece) {
    clearHint();
    const [x,y] = screen(p.center), small = Math.min(p.width,p.height);
    const bottom = room(), covered = () => screen(p.center)[1] > bottom; // 下のボタンの列に隠れる所
    if (x < 14 || y < 14 || x > width-14 || covered() || small*scale()<28)
      centerOn(Math.min(most, Math.max(transform.k, 32/(fit*small))), p.center);
    for (let i = 0; i < 3 && covered(); i++) centerOn(transform.k*1.6, p.center); // 端で動かせないときは拡大する
    svg("path", hintLayer, { class: "hint-line", d: p.d, pathLength: 1 });
    const center = svg("g", hintLayer, { transform: `translate(${p.center.join(" ")})` });
    const rings = svg("g", center, { class: "rings", transform: `scale(${1/scale()})` });
    for (let i=0; i<3; i++) svg("circle", rings, { r: 6 });
    hintTimer = window.setTimeout(clearHint, hintDuration);
  }
  // 難易度ごとのヒント：NORMAL は正解のあたりの範囲を光らせ、HARD は「ここではない」所を暗くする
  function area(ps: Piece[], far: boolean) {
    clearHint();
    if (far) surface.call(behavior.transform, overview);
    else {
      const l = Math.min(...ps.map(p => p.left)), t = Math.min(...ps.map(p => p.top));
      const r = Math.max(...ps.map(p => p.left+p.width)), b = Math.max(...ps.map(p => p.top+p.height));
      const [x0,y0] = screen([l,t]), [x1,y1] = screen([r,b]), bottom = room();
      const middle: Point = [(l+r)/2,(t+b)/2];
      if (x0 < 0 || y0 < 0 || x1 > width || y1 > bottom) centerOn(Math.min(transform.k, .85*Math.min(width/((r-l)*fit), bottom/((b-t)*fit))), middle);
      for (let i = 0; i < 3 && screen(middle)[1] > bottom; i++) centerOn(transform.k*1.6, middle); // 地図の端で動かせないときは拡大する（ピンポイントと同じ）
    }
    // 1 本の形にまとめて塗る（重なりが濃くなって HARD の境目が透けないように）
    svg("path", svg("g", hintLayer, { class: far ? "hint-far" : "hint-near" }), { d: ps.map(p => p.d).join("") });
    hintTimer = window.setTimeout(clearHint, hintDuration);
  }
  signal.addEventListener("abort", () => {
    clearHint(); observer.disconnect(); behavior.on("start zoom end", null); surface.interrupt().on(".zoom", null);
    if (mousePan) { select(window).on("mousemove.zoom mouseup.zoom", null); dragEnable(window, false); }
  }, {once:true});
  return { canvas, nodes, show, setLoose, dropLoose, labelLayout,
    // つかんでいる間はゴーストを使うので盤面のピースを隠す
    holdLoose(id: string, on: boolean) { looseNodes.get(id)?.classList.toggle("held", on); labelLayout(); },
    selectLoose(id: string | null) { for (const [key,g] of looseNodes) g.classList.toggle("selected", key === id); }, hint, area, clearHint, magnify, screen, local, scale,
    zone(d: string) { zoneLayer.replaceChildren(); if (d) svg("path", zoneLayer, { class: "zone", d }); },
    showAll() { if (level === "hard") void showRoads(data, roads, signal); borders.style.display = ""; world.append(lake); surface.call(behavior.transform,overview); }, focus: centerOn, zoom: () => transform.k,
    unite(on: boolean) {
      united = on; canvas.classList.toggle("united",on); labelLayout();
      for (const g of nodes.values()) g.setAttribute("aria-hidden",String(on));
    },
    onChange(callback: () => void) { onViewChange = callback; },
    roomy,
    tell(ids: string[]) { placed.clear(); for (const id of ids) placed.add(id); labelLayout(); }, // クイズで、答えた所の名前だけを出す
    labelVisible(id: string) { return texts.get(id)?.el.style.visibility === ""; },
    reveal(point: Point) {
      const [x,y] = screen(point);
      if (x < 0 || y < 0 || x > width || y > height) centerOn(transform.k, point);
    },
    setKana(value: boolean) { if (value !== kana) { kana = value; measureLabels(); } labelLayout(); } };
}
export type MapView = ReturnType<typeof mapView>;
