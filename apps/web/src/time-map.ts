import { select, zoom, zoomIdentity, dragEnable, type ZoomTransform, type D3ZoomEvent } from "d3";
import { feature, merge } from "topojson-client";
import type { Topology, Polygon as TopoPolygon, MultiPolygon } from "topojson-specification";
import { contains, type Point, type Polygon } from "./rules.ts";
import { REGIONS } from "./regions.ts";
import { share, yearAtShare } from "./time-rules.ts";

export interface TimeMap {
  readonly years: number[]; // 地図のある年
  readonly start: number;
  readonly end: number;
  set(year: number, glow: boolean): void;
  magnify(factor: number): void;
  reset(): void;
  count(year: number): number; // 見せている範囲の市区町村の数
}

type Rect = [number, number, number, number];
interface Properties { n: string; x?: number; c?: number; p?: string }
type Geometry = TopoPolygon<Properties> | MultiPolygon<Properties>;
interface MapFile extends Topology<{
  pieces: { type: "GeometryCollection"; geometries: Geometry[] };
}> {
  at: number;
  frames?: Record<string, Rect>;
}
interface Arc { points: Float32Array; box: Rect; owners: number[] }
interface Lines { arcs: Arc[] }
interface Area { polygons: Polygon[]; boxes: Rect[]; box: Rect }
interface Piece extends Area { properties: Properties }
interface Bundle extends Lines { at: number }
interface Era {
  at: number;
  drops: { at: number; lost: number }[];
  arcs: Arc[];
  pieces: Piece[];
  land: Area;
  lakes: Area;
  remaining: Lines;
  bundles: Bundle[];
  changes: Map<number, number>;
}
interface Tile { image: ImageBitmap; x: number; y: number; width: number; height: number }
interface Flash { bundle: Bundle; born: number }

const emptyBox = (): Rect => [Infinity,Infinity,-Infinity,-Infinity];
function include(box: Rect, x: number, y: number) {
  box[0] = Math.min(box[0],x); box[1] = Math.min(box[1],y);
  box[2] = Math.max(box[2],x); box[3] = Math.max(box[3],y);
}
function area(polygons: Polygon[]): Area {
  const box = emptyBox(), boxes = polygons.map(([outer]) => {
    const b = emptyBox();
    for (const [x,y] of outer) include(b,x,y);
    include(box,b[0],b[1]); include(box,b[2],b[3]);
    return b;
  });
  return { polygons,boxes,box };
}
const overlaps = (a: Rect, b: Rect) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
const inside = (box: Rect, [x,y]: Point) => box[0] <= x && x <= box[2] && box[1] <= y && y <= box[3];
const mixed = (n: number) => Math.imul(n,2654435761) >>> 0;

// keep は見せるピース。県だけの地図では、最後にその県になるピースだけを残す
function decode(topo: MapFile, keep: Set<number>): Era {
  const { scale: [sx,sy], translate: [tx,ty] } = topo.transform!;
  const arcs: Arc[] = topo.arcs.map(raw => {
    let x = 0, y = 0;
    const points = new Float32Array(raw.length*2), box = emptyBox();
    raw.forEach((p,i) => {
      x += p[0]; y += p[1];
      points[i*2] = x*sx+tx; points[i*2+1] = y*sy+ty;
      include(box,points[i*2],points[i*2+1]);
    });
    return { points,box,owners:[] };
  });
  const geometries = topo.objects.pieces.geometries;
  const pieces = geometries.map((g,i): Piece => {
    if (!keep.has(i)) return { polygons:[],boxes:[],box:emptyBox(),properties:g.properties! };
    const polygons = g.type === "Polygon" ? [g.arcs] : g.arcs;
    for (const polygon of polygons) for (const ring of polygon) for (const id of ring) {
      const owners = arcs[id < 0 ? ~id : id].owners;
      if (!owners.includes(i)) owners.push(i);
    }
    const shape = feature(topo,g as TopoPolygon<Properties>).geometry as { type: "Polygon"; coordinates: Polygon } | { type: "MultiPolygon"; coordinates: Polygon[] };
    return { ...area(shape.type === "Polygon" ? [shape.coordinates] : shape.coordinates), properties:g.properties! };
  });
  const land = area(merge(topo,geometries.filter((_,i) => keep.has(i))).coordinates as Polygon[]);
  return {
    at:topo.at, drops:[], arcs,pieces, land, lakes:area(land.polygons.flatMap(rings => rings.slice(1).map(ring => [ring]))),
    remaining:{ arcs:[] }, bundles:[], changes:new Map()
  };
}

function connect(a: Era, b: Era) {
  // 消える年は全国のまとまりで決める。県だけの地図でも、同じ場所は同じ年に消える
  const members = new Map<number, number>(), shown = new Map<number, number>();
  for (const piece of a.pieces) {
    const x = piece.properties.x;
    if (x === undefined) continue;
    members.set(x,(members.get(x) ?? 0)+1);
    if (piece.polygons.length) shown.set(x,(shown.get(x) ?? 0)+1);
  }
  const groups = [...members].filter(([,count]) => count > 1).map(([x]) => x)
    .sort((x,y) => mixed(x)-mixed(y) || x-y);
  const disappearing = new Map<number, Arc[]>(groups.map(x => [x,[]]));
  for (const arc of a.arcs) {
    if (arc.owners.length !== 2) continue;
    const [left,right] = arc.owners.map(i => a.pieces[i].properties.x);
    if (left !== undefined && left === right) disappearing.get(left)!.push(arc);
    else a.remaining.arcs.push(arc);
  }
  const count = Math.min(48,groups.length);
  for (let i = 0; i < count; i++) {
    const from = Math.floor(i*groups.length/count), to = Math.floor((i+1)*groups.length/count);
    const at = yearAtShare(a.at,b.at,(from+to)/2/groups.length), bundle = groups.slice(from,to);
    for (const x of bundle) {
      a.changes.set(x,at); // 名前と数も、線と同じ年に変える
      a.drops.push({ at,lost:(shown.get(x) ?? 1)-1 });
    }
    a.bundles.push({ at,arcs:bundle.flatMap(x => disappearing.get(x)!) });
  }
}

export async function timeMap(
  host: HTMLElement, focus: string, signal: AbortSignal,
  onPick: (pick: { names: string[]; now: number; pref: string } | null) => void
): Promise<TimeMap> {
  signal.throwIfAborted();
  const urls = import.meta.glob<string>("./maps/time/*.json", { query:"?url", import:"default", eager:true });
  const paths = Object.keys(urls).sort((a,b) => Number(a.split("/").pop()!.slice(0,-5))-Number(b.split("/").pop()!.slice(0,-5)));
  const files = await Promise.all(paths.map(async path => {
    const response = await fetch(urls[path],{ signal });
    if (!response.ok) throw Error("map");
    return await response.json() as MapFile;
  }));
  signal.throwIfAborted();
  if (!files.length) throw Error("map");
  const lastFile = files.at(-1)!;
  const codes = focus.startsWith("pref-") ? [focus.slice(5)] : focus.startsWith("region-") ? REGIONS[Number(focus.slice(7))-1].prefCodes : null;
  const keeps: Set<number>[] = [];
  for (const file of [...files].reverse()) {
    const next = keeps[0];
    keeps.unshift(new Set(file.objects.pieces.geometries.flatMap(({properties:p},i) => !codes || (next ? next.has(p!.x!) : codes.includes(p!.p!)) ? [i] : [])));
  }
  const reliefIndex = Object.values(import.meta.glob<Record<string,[number,number,number]>>(
    "./maps/2026/relief/index.json", { import:"default", eager:true }
  ))[0];
  const nation = lastFile.frames!.japan;
  const [mx,my,k] = reliefIndex?.japan ?? [nation[0],nation[3],1000/Math.max(nation[2]-nation[0],nation[3]-nation[1])];
  const view = ([west,south,east,north]: Rect): Rect => [(west-mx)*k,(my-north)*k,(east-mx)*k,(my-south)*k];
  const frames = Object.fromEntries(Object.entries(lastFile.frames!).map(([id,box]) => [id,view(box)]));
  const converted = files.map(topo => {
    const { scale:[sx,sy], translate:[tx,ty] } = topo.transform!;
    return { ...topo, transform:{ scale:[sx*k,-sy*k] as Point, translate:[(tx-mx)*k,(my-ty)*k] as Point } };
  });
  const eras = converted.map((topo,i) => decode(topo,keeps[i])), last = eras.at(-1)!;
  for (let i = 0; i < eras.length-1; i++) connect(eras[i],eras[i+1]);
  last.remaining.arcs = last.arcs.filter(arc => arc.owners.length === 2);
  const finalTopo = converted.at(-1)!, finalGeometries = finalTopo.objects.pieces.geometries;
  const around = codes && area(merge(finalTopo,finalGeometries).coordinates as Polygon[]); // 県だけの地図の、まわりの陸地
  const colors = Array.from({ length:5 }, (_,c) => {
    const geometries = finalGeometries.filter(g => g.properties!.c === c);
    return area(geometries.length ? merge(finalTopo,geometries).coordinates as Polygon[] : []);
  });
  const borders: Lines = { arcs:last.arcs.filter(arc => arc.owners.length === 2
    && last.pieces[arc.owners[0]].properties.p !== last.pieces[arc.owners[1]].properties.p) };
  const events = eras.flatMap(era => era.bundles).sort((a,b) => a.at-b.at);
  const tiles: Tile[] = [];
  signal.addEventListener("abort", () => {
    for (const tile of tiles) tile.image.close();
    tiles.length = 0;
  }, { once:true });
  const reliefUrls = import.meta.glob<string>("./maps/2026/relief/*/*.webp", { query:"?url", import:"default", eager:true });
  // 地形は待たずに始め、届いたものから描き足す
  async function loadRelief() {
    if (!reliefIndex?.[focus]) return;
    const [rx,ry,rk] = reliefIndex[focus], zoomed = k/rk;
    await Promise.all(Object.entries(reliefUrls).filter(([path]) => path.startsWith(`./maps/2026/relief/${focus}/`)).map(async ([path,url]) => {
      try {
        const response = await fetch(url,{ signal });
        if (!response.ok) return;
        const image = await createImageBitmap(await response.blob());
        if (signal.aborted) { image.close(); return; }
        const [x,y,width,height] = path.split("/").pop()!.slice(0,-5).split("_").map(n => Number(n)*zoomed);
        tiles.push({ image,x:(rx-mx)*k+x,y:(my-ry)*k+y,width,height });
        drawAll();
      } catch { /* 読み込めなければ紙の色のまま */ }
    }));
  }

  const style = getComputedStyle(document.documentElement);
  const css = (name: string) => style.getPropertyValue("--"+name).trim();
  const palette = { near:css("near"), nearLine:css("near-line"), plate:css("plate"), edge:css("edge"), white:css("white"), accent:css("accent"), colors:colors.map((_,i) => css("c"+i)) };
  const canvases = Array.from({ length:5 }, (_,i) => {
    const canvas = document.createElement("canvas");
    canvas.className = "time-canvas";
    if (i === 4) {
      canvas.setAttribute("role","img"); canvas.setAttribute("aria-label","市区町村の地図");
    } else {
      canvas.setAttribute("aria-hidden","true"); canvas.style.pointerEvents = "none";
    }
    host.append(canvas);
    return canvas;
  });
  const contexts = canvases.map(canvas => canvas.getContext("2d")!);
  const top = canvases[4], surface = select(top);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let width = 1, height = 1, dpr = 1, least = 1, most = 60;
  let transform = zoomIdentity, initial = zoomIdentity, overview = zoomIdentity;
  let year = eras[0].at, pair = 0, gone = 0, initialized = false, mousePan = false, moving = false;
  let flashes: Flash[] = [], animation = 0;
  let picked: { ids: number[]; names: string[]; positions: number[]; pref: string } | null = null;
  let selectedEra = -1, selectedPiece = -1, reported = -1;
  let cacheScale = 0, cacheBox: Rect = emptyBox();
  let linePaths = new WeakMap<Lines, Path2D>(), areaPaths = new WeakMap<Area, Path2D>();

  const extent = (): [Point,Point] => [[0,0],[width,height]];
  const center = (box: Rect): Point => [(box[0]+box[2])/2,(box[1]+box[3])/2];
  const centered = (scale: number, [x,y]: Point) => zoomIdentity.translate(width/2,height/2).scale(scale).translate(-x,-y);
  const fit = (box: Rect) => centered(.88*Math.min(width/(box[2]-box[0]),height/(box[3]-box[1])),center(box));
  const nationalBox = (around || last.land).box;
  const viewport = (): Rect => {
    const [x0,y0] = transform.invert([0,0]), [x1,y1] = transform.invert([width,height]);
    return [x0,y0,x1,y1];
  };
  function checkCache() {
    const box = viewport();
    // 指で動かしている間は粗いまま使い回し、離してから作り直す（作り直しは重く、途中でやると引っかかる）
    const ratio = moving ? 2.6 : 1.3;
    if (cacheScale && transform.k/cacheScale <= ratio && cacheScale/transform.k <= ratio
      && box[0] >= cacheBox[0] && box[1] >= cacheBox[1] && box[2] <= cacheBox[2] && box[3] <= cacheBox[3]) return;
    cacheScale = transform.k;
    const dx = width/transform.k*.8, dy = height/transform.k*.8;
    cacheBox = [box[0]-dx,box[1]-dy,box[2]+dx,box[3]+dy];
    linePaths = new WeakMap(); areaPaths = new WeakMap();
  }
  function linesPath(lines: Lines) {
    const old = linePaths.get(lines);
    if (old) return old;
    const path = new Path2D(), distance = (.6/cacheScale)**2;
    for (const arc of lines.arcs) {
      if (!overlaps(arc.box,cacheBox)) continue;
      const p = arc.points;
      if (!p.length) continue;
      let x = p[0], y = p[1];
      path.moveTo(x,y);
      for (let i = 2; i < p.length; i += 2) {
        const nx = p[i], ny = p[i+1];
        if (i < p.length-2 && (nx-x)**2+(ny-y)**2 < distance) continue;
        path.lineTo(nx,ny); x = nx; y = ny;
      }
    }
    linePaths.set(lines,path);
    return path;
  }
  function areaPath(shape: Area) {
    const old = areaPaths.get(shape);
    if (old) return old;
    const path = new Path2D(), distance = (.6/cacheScale)**2;
    for (const [i,polygon] of shape.polygons.entries()) for (const ring of polygon) {
      if (!ring.length || !overlaps(shape.boxes[i],cacheBox)) continue;
      let [x,y] = ring[0];
      path.moveTo(x,y);
      for (let i = 1; i < ring.length; i++) {
        const [nx,ny] = ring[i];
        if (i < ring.length-1 && (nx-x)**2+(ny-y)**2 < distance) continue;
        path.lineTo(nx,ny); x = nx; y = ny;
      }
      path.closePath();
    }
    areaPaths.set(shape,path);
    return path;
  }
  function clear(index: number) {
    const ctx = contexts[index];
    ctx.setTransform(1,0,0,1,0,0);
    ctx.clearRect(0,0,canvases[index].width,canvases[index].height);
    ctx.setTransform(dpr*transform.k,0,0,dpr*transform.k,dpr*transform.x,dpr*transform.y);
    ctx.globalAlpha = 1; ctx.lineJoin = "round"; ctx.lineCap = "round";
    return ctx;
  }
  function stroke(ctx: CanvasRenderingContext2D, path: Path2D, color: string, px: number, alpha = 1) {
    ctx.strokeStyle = color; ctx.lineWidth = px/transform.k; ctx.globalAlpha = alpha;
    ctx.stroke(path); ctx.globalAlpha = 1;
  }
  function drawLand(index: number, era: Era) {
    const ctx = clear(index), path = areaPath(era.land);
    const thin = Math.max(.35,Math.min(1,transform.k/.7));
    if (around && !index) {
      ctx.fillStyle = palette.near; ctx.fill(areaPath(around),"evenodd");
      stroke(ctx,areaPath(around),palette.nearLine,thin);
    }
    if (!index) { // 2 枚目にも付けると、重なって濃くなる
      stroke(ctx,path,palette.white,18*thin,.35);
      stroke(ctx,path,palette.white,9*thin,.75);
    }
    // 湖の中まで白くなるので、穴は抜いて海の色を見せる
    ctx.globalCompositeOperation = "destination-out"; ctx.fill(areaPath(era.lakes)); ctx.globalCompositeOperation = "source-over";
    ctx.save();
    ctx.clip(path,"evenodd");
    ctx.fillStyle = palette.plate; ctx.fill(path,"evenodd");
    const box = viewport();
    for (const tile of tiles) {
      if (overlaps([tile.x,tile.y,tile.x+tile.width,tile.y+tile.height],box))
        ctx.drawImage(tile.image,tile.x,tile.y,tile.width,tile.height);
    }
    ctx.globalAlpha = .2;
    colors.forEach((shape,i) => {
      ctx.fillStyle = palette.colors[i]; ctx.fill(areaPath(shape),"evenodd");
    });
    ctx.globalAlpha = 1;
    stroke(ctx,linesPath(borders),palette.edge,1.8*thin,.85);
    ctx.restore();
    stroke(ctx,path,palette.edge,.9*thin,.85);
  }
  // 引いているときは 0、いちばん寄ると 1。線は寄るほど太く濃くする
  const closeness = () => Math.max(0,Math.min(1,Math.log(transform.k/least)/Math.log(60)));
  function drawEdges() {
    const ctx = clear(2), era = eras[pair], detail = closeness();
    const px = .5+.7*detail, alpha = .45+.4*detail;
    stroke(ctx,linesPath(era.remaining),palette.edge,px,alpha);
    for (let i = gone; i < era.bundles.length; i++) stroke(ctx,linesPath(era.bundles[i]),palette.edge,px,alpha);
  }
  function drawSelection() {
    const ctx = clear(4);
    if (selectedPiece >= 0) stroke(ctx,areaPath(eras[selectedEra].pieces[selectedPiece]),palette.accent,2.5);
  }
  function drawFlashes(now: number) {
    const ctx = clear(3), wide = 1+2.5*closeness();
    flashes = reduced.matches ? [] : flashes.filter(flash => now-flash.born < 700);
    for (const flash of flashes) {
      const age = Math.max(0,now-flash.born);
      const amount = age <= 200 ? age/200 : 1-(age-200)/500;
      stroke(ctx,linesPath(flash.bundle),palette.white,.8+wide*amount,age <= 200 ? 1 : amount);
    }
  }
  function animate(now: number) {
    animation = 0;
    if (signal.aborted) return;
    checkCache(); drawFlashes(now);
    if (flashes.length) animation = requestAnimationFrame(animate);
  }
  function stopFlashes() {
    flashes = [];
    cancelAnimationFrame(animation); animation = 0;
    clear(3);
  }
  function opacity() {
    canvases[1].style.opacity = pair === eras.length-1 ? "0" : String(share(eras[pair].at,eras[pair+1].at,year));
  }
  function drawAll() {
    checkCache();
    drawLand(0,eras[pair]);
    if (pair < eras.length-1) drawLand(1,eras[pair+1]); else clear(1);
    opacity(); drawEdges(); drawFlashes(performance.now()); drawSelection();
  }
  function pickEra(ids: number[]) {
    if (pair === eras.length-1) return pair;
    const piece = eras[pair].pieces[ids[pair]];
    const x = piece?.properties.x;
    const change = x === undefined ? eras[pair+1].at : eras[pair].changes.get(x) ?? eras[pair+1].at;
    return year >= change ? pair+1 : pair;
  }
  function updateSelection(force = false) {
    const index = picked ? pickEra(picked.ids) : -1;
    const id = picked ? picked.ids[index] : -1;
    if (index !== selectedEra || id !== selectedPiece) {
      selectedEra = index; selectedPiece = id; drawSelection();
    }
    if (!picked) {
      if (force) onPick(null);
      return;
    }
    const now = picked.positions[index];
    if (force || now !== reported) {
      reported = now; onPick({ names:[...picked.names],now,pref:picked.pref });
    }
  }

  const behavior = zoom<HTMLCanvasElement, unknown>().clickDistance(4).extent(extent)
    .on("start", (event: D3ZoomEvent<HTMLCanvasElement, unknown>) => { mousePan = event.sourceEvent?.type === "mousedown"; moving = !!event.sourceEvent; })
    .on("zoom", (event: D3ZoomEvent<HTMLCanvasElement, unknown>) => {
      if (signal.aborted) return;
      transform = event.transform; drawAll();
    })
    .on("end", () => { mousePan = false; if (moving) { moving = false; drawAll(); } });
  const constrain = behavior.constrain();
  behavior.constrain((t,box,bounds) => t.k <= least ? overview : constrain(t,box,bounds));
  surface.call(behavior).on("dblclick.zoom",null);

  const at = (t: ZoomTransform) => Math.abs(transform.k-t.k) < 1e-9 && Math.abs(transform.x-t.x) < 1e-6 && Math.abs(transform.y-t.y) < 1e-6;
  function resize() {
    if (signal.aborted) return;
    const middle = transform.invert([width/2,height/2]), scale = transform.k, whole = at(overview), first = !initialized || at(initial);
    width = Math.max(1,host.clientWidth); height = Math.max(1,host.clientHeight);
    dpr = Math.min(2,window.devicePixelRatio || 1);
    for (const canvas of canvases) {
      canvas.width = Math.max(1,Math.round(width*dpr));
      canvas.height = Math.max(1,Math.round(height*dpr));
    }
    overview = fit(nationalBox); least = overview.k; most = least*60;
    const wanted = fit(frames[focus] ?? frames.japan);
    initial = centered(Math.max(least,Math.min(most,wanted.k)),center(frames[focus] ?? frames.japan));
    const low = overview.invert([0,0]), high = overview.invert([width,height]);
    behavior.scaleExtent([least,most]).translateExtent([low,high]);
    const next = first ? initial : whole ? overview : centered(Math.max(least,Math.min(most,scale)),middle);
    initialized = true; cacheScale = 0;
    surface.call(behavior.transform,behavior.constrain()(next,extent(),behavior.translateExtent()));
  }
  top.addEventListener("click", event => {
    if (event.defaultPrevented) return;
    const rect = top.getBoundingClientRect();
    const point = transform.invert([(event.clientX-rect.left)*width/rect.width,(event.clientY-rect.top)*height/rect.height]);
    const ids = eras.map(era => era.pieces.findIndex(piece => inside(piece.box,point) && contains(piece.polygons,point)));
    const index = pickEra(ids);
    reported = -1;
    if (ids[index] < 0) picked = null;
    else {
      const names: string[] = [], positions: number[] = [];
      eras.forEach((era,i) => {
        const name = era.pieces[ids[i]]?.properties.n ?? "";
        if (!names.length || names.at(-1) !== name) names.push(name);
        positions.push(names.length-1);
      });
      picked = { ids,names,positions,pref:last.pieces[ids.at(-1)!]?.properties.p ?? "" };
    }
    updateSelection(true);
  }, { signal });
  reduced.addEventListener("change", () => { if (reduced.matches) stopFlashes(); }, { signal });
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  signal.addEventListener("abort", () => {
    observer.disconnect(); cancelAnimationFrame(animation);
    behavior.on("start zoom end",null); surface.interrupt().on(".zoom",null);
    if (mousePan) {
      select(window).on("mousemove.zoom mouseup.zoom",null);
      dragEnable(window,false);
    }
    flashes = []; picked = null;
    for (const canvas of canvases) { canvas.remove(); canvas.width = 0; canvas.height = 0; }
  }, { once:true });
  resize();
  void loadRelief();

  return {
    years:eras.map(era => era.at), start:eras[0].at, end:last.at,
    set(value,glow) {
      if (signal.aborted || !Number.isFinite(value)) return;
      const next = Math.max(eras[0].at,Math.min(last.at,value)), previous = year;
      if (next < previous) stopFlashes();
      else if (glow && !reduced.matches && next > previous) {
        const crossed = events.filter(bundle => bundle.at > previous && bundle.at <= next).slice(-8);
        if (crossed.length) {
          const born = performance.now();
          flashes.push(...crossed.map(bundle => ({ bundle,born })));
          if (!animation) animation = requestAnimationFrame(animate);
        }
      }
      year = next;
      let index = eras.length-1;
      while (index > 0 && eras[index].at > year) index--;
      const count = eras[index].bundles.filter(bundle => bundle.at <= year).length;
      const changed = index !== pair, edgesChanged = changed || count !== gone;
      pair = index; gone = count;
      if (changed) {
        checkCache(); drawLand(0,eras[pair]);
        if (pair < eras.length-1) drawLand(1,eras[pair+1]); else clear(1);
      }
      opacity();
      if (edgesChanged) drawEdges();
      updateSelection();
    },
    magnify(factor) {
      if (signal.aborted) return;
      if (factor) surface.call(behavior.scaleBy,factor);
      else {
        const next = at(overview) ? initial : overview;
        surface.call(behavior.transform,behavior.constrain()(next,extent(),behavior.translateExtent()));
      }
    },
    count(value) {
      let index = eras.length-1;
      while (index > 0 && eras[index].at > value) index--;
      return eras[index].drops.reduce((n,drop) => drop.at <= value ? n-drop.lost : n,keeps[index].size);
    },
    reset() {
      if (signal.aborted) return;
      picked = null; reported = -1; updateSelection(true);
    }
  };
}
