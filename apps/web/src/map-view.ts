import { select, zoom, zoomIdentity, type ZoomTransform, type D3ZoomEvent, dragEnable } from "d3";
import { icon } from "./icons.ts";
import type { MapData, Piece } from "./maps.ts";
import { milliseconds, type Point } from "./rules.ts";

function svg<K extends keyof SVGElementTagNameMap>(tag: K, parent: Element, attrs: Record<string, string | number> = {}) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, val] of Object.entries(attrs)) el.setAttribute(key, String(val));
  parent.append(el);
  return el;
}
export function mapView(host: HTMLElement, data: MapData, mode: "home" | "play" | "look", slots: boolean, signal: AbortSignal) {
  const canvas = svg("svg", host, { class: "map-svg", role: mode === "home" ? "img" : "application",
    "aria-label": mode === "play" ? "地図。矢印で移動、Enterで置く、Escapeでトレイへ" : "選択地図", tabindex: mode === "home" ? -1 : 0 });
  const world = svg("g", canvas);
  svg("path", world, { d: data.context, class: "context" });
  for (const { box: [x,y,width,height] } of data.insets) svg("rect", world, { x,y,width,height, class: "inset" });
  for (const cls of ["shadow wide","shadow middle","shadow narrow","plate"]) svg("path", world, { class: cls, d: data.plate });
  if (slots) svg("path", world, { class: "slots", d: data.slots });
  const shapes = svg("g", world);
  const labels = svg("g", world, { class: "labels" });
  const hintLayer = svg("g", world, { class: "hint-layer" });
  const nodes = new Map<string, SVGGElement>(), texts = new Map<string, SVGTextElement>();
  const placed = new Set<string>();
  for (const p of data.pieces) {
    const g = svg("g", shapes, { class: `piece c${p.c}`, "data-id": p.id });
    svg("path", g, { class: "piece-fill", d: p.d });
    if (mode === "home") svg("title", g).textContent = p.name;
    if (mode === "play") g.style.display = "none";
    else if (mode === "look") placed.add(p.id);
    nodes.set(p.id, g);
    if (mode !== "home") texts.set(p.id, svg("text", labels, { "text-anchor": "middle", dy: ".35em" }));
  }
  const captions = data.insets.map(({label, box}) => {
    const el = svg("text", world, { class: "inset-label", dy: "1em" });
    el.textContent = label;
    return { el, box };
  });
  const ordered = [...data.pieces].sort((a,b) => b.area - a.area);
  let width = 1, height = 1, fit = 1, ox = 0, oy = 0, transform = zoomIdentity, kana = false;
  let hintTimer = 0, mousePan = false;
  const scale = () => fit * transform.k;
  const screen = ([x,y]: Point): Point => transform.apply([ox + x * fit, oy + y * fit]);
  const local = (p: Point): Point => {
    const [x,y] = transform.invert(p);
    return [(x - ox) / fit, (y - oy) / fit];
  };
  const labelWidths = new Map<string, number>(), captionWidths = new Map<string, number>();
  const anchors = new Map<string, Point>();
  function position(el: SVGTextElement, point: Point) {
    el.setAttribute("transform", `translate(${point.join(" ")}) scale(${1/scale()})`);
  }
  function labelLayout() {
    const missing = new Map<string, SVGTextElement>();
    for (const p of ordered) {
      if (!placed.has(p.id)) continue;
      const el = texts.get(p.id)!;
      const name = kana ? p.yomi : p.name;
      if (el.textContent !== name) el.textContent = name;
      if (!labelWidths.has(name)) missing.set(name, el);
    }
    for (const [name, el] of missing) labelWidths.set(name, el.getComputedTextLength());
    for (const { el } of captions) {
      const name = el.textContent!;
      if (!captionWidths.has(name)) captionWidths.set(name, el.getComputedTextLength());
    }

    const used: [number,number,number,number][] = [];
    anchors.clear();
    for (const p of ordered) {
      if (!placed.has(p.id)) continue;
      const el = texts.get(p.id)!, w = labelWidths.get(el.textContent!)!;
      for (const point of p.labelPoints) {
        const [x,y] = screen(point);
        if (x < 0 || y < 0 || x > width || y > height) continue;
        const box: [number,number,number,number] = [x-w/2-2,y-8.5,x+w/2+2,y+8.5];
        if (used.some(b => box[0]<b[2] && box[2]>b[0] && box[1]<b[3] && box[3]>b[1])) continue;
        used.push(box);
        anchors.set(p.id, point);
        position(el, point);
        break;
      }
      el.style.visibility = anchors.has(p.id) ? "" : "hidden";
    }
    for (const { el, box } of captions)
      el.style.visibility = captionWidths.get(el.textContent!)! + 8 <= box[2]*scale() ? "" : "hidden";
  }
  function draw(t: ZoomTransform) {
    transform = t;
    const s = scale(), [x,y] = screen([0,0]);
    world.style.setProperty("--k", String(Math.max(.35, Math.min(1, s/.7))));
    world.setAttribute("transform", `translate(${x} ${y}) scale(${s})`);
    for (const [id, point] of anchors) position(texts.get(id)!, point);
    for (const { el, box } of captions) el.setAttribute("transform", `translate(${box[0]+4/s} ${box[1]+3/s}) scale(${1/s})`);
    const rings = hintLayer.querySelector(".rings");
    rings?.setAttribute("transform", `scale(${1/s})`);
  }
  const hintDuration = milliseconds(getComputedStyle(host).getPropertyValue("--hint-duration"));
  const surface = select(canvas);
  const behavior = zoom<SVGSVGElement, unknown>().scaleExtent([1,16]).extent((): [Point,Point] => [[0,0],[width,height]])
    .on("start", (e: D3ZoomEvent<SVGSVGElement, unknown>) => { mousePan = e.sourceEvent?.type === "mousedown"; })
    .on("zoom", (e: D3ZoomEvent<SVGSVGElement, unknown>) => draw(e.transform))
    .on("end", () => { mousePan = false; labelLayout(); });
  if (mode !== "home") surface.call(behavior).on("dblclick.zoom", null);
  function centerOn(k: number, p: Point) {
    const next = zoomIdentity.translate(width/2, height/2).scale(k).translate(-ox-p[0]*fit, -oy-p[1]*fit);
    const constrained = behavior.constrain()(next, [[0,0],[width,height]], behavior.translateExtent());
    surface.call(behavior.transform, constrained);
  }
  function resize() {
    const middle = local([width/2,height/2]);
    width = Math.max(1,canvas.clientWidth); height = Math.max(1,canvas.clientHeight);
    fit = Math.min(width/data.view[0], height/data.view[1]) * (mode === "home" ? .86 : .84);
    ox = (width - fit*data.view[0])/2; oy = (height-fit*data.view[1])/2;
    behavior.translateExtent([[0,0],[width,height]]);
    if (transform.k > 1) centerOn(transform.k, middle);
    else { draw(zoomIdentity); labelLayout(); }
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  function fontsLoaded() {
    labelWidths.clear(); captionWidths.clear(); labelLayout();
  }
  void document.fonts.ready.then(() => {
    if (signal.aborted) return;
    fontsLoaded();
    document.fonts.addEventListener("loadingdone", fontsLoaded, {signal});
  });
  function magnify(factor: number) {
    if (!factor) surface.call(behavior.transform, zoomIdentity);
    else surface.call(behavior.scaleBy, factor);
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
    node.style.display = "";
    if (from) {
      node.style.setProperty("--dx", (from[0]-p.center[0])+"px");
      node.style.setProperty("--dy", (from[1]-p.center[1])+"px");
      node.classList.add("arrived");
    }
  }
  function clearHint() { window.clearTimeout(hintTimer); hintLayer.replaceChildren(); }
  function hint(p: Piece) {
    clearHint();
    const [x,y] = screen(p.center), small = Math.max(.01, Math.min(p.width,p.height));
    if (x < 14 || y < 14 || x > width-14 || y > height-14 || small*scale()<28)
      centerOn(Math.min(16, Math.max(transform.k, 32/(fit*small))), p.center);
    svg("path", hintLayer, { class: "hint-line", d: p.d, pathLength: 1 });
    const center = svg("g", hintLayer, { transform: `translate(${p.center.join(" ")})` });
    const rings = svg("g", center, { class: "rings", transform: `scale(${1/scale()})` });
    for (let i=0; i<3; i++) svg("circle", rings, { r: 6 });
    hintTimer = window.setTimeout(clearHint, hintDuration);
  }
  signal.addEventListener("abort", () => {
    clearHint(); observer.disconnect(); behavior.on("start zoom end", null); surface.interrupt().on(".zoom", null);
    if (mousePan) { select(window).on("mousemove.zoom mouseup.zoom", null); dragEnable(window, false); }
  }, {once:true});
  return { canvas, nodes, show, labelLayout, hint, clearHint, magnify, screen, local, scale,
    reveal(point: Point) {
      const [x,y] = screen(point);
      if (x < 0 || y < 0 || x > width || y > height) centerOn(transform.k, point);
    },
    setKana(value: boolean) { kana = value; labelLayout(); } };
}
export type MapView = ReturnType<typeof mapView>;
