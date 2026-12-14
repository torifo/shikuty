import { select, zoom, zoomIdentity, dragEnable, type ZoomTransform, type D3ZoomEvent } from "d3";
import { feature, merge } from "topojson-client";
import type { Topology, Polygon as TopoPolygon, MultiPolygon } from "topojson-specification";
import { lakePath } from "./lakes.ts";
import { contains, shape, type Point, type Polygon } from "./rules.ts";
import { REGIONS } from "./regions.ts";
import { share, yearAtShare } from "./time-rules.ts";

export interface Name { name: string; from: number | null }

export interface TimeMap {
  readonly years: number[]; // 地図のある年
  readonly start: number;
  readonly end: number;
  readonly canvas: HTMLCanvasElement; // キー操作を受ける
  step(delta: 1 | -1): string;         // 次・前を選ぶ。全国では県を選んでコードを返す
  set(year: number, glow: boolean): void;
  magnify(factor: number): void;
  reset(): void;
  count(year: number): number; // 見せている範囲の市区町村の数
}

type Rect = [number, number, number, number];
interface Properties { n: string; x?: number; c?: number; p?: string; d?: number; s?: number }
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
interface Piece { properties: Properties; box: Rect; shown: boolean; shape?: Area }
interface Bundle extends Lines { at: number }
interface Era {
  at: number;
  topo: MapFile;
  drops: { at: number; lost: number }[];
  arcs: Arc[];
  pieces: Piece[];
  land?: Area;
  lakes?: Area;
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
  const geometries = topo.objects.pieces.geometries;
  const rings = (g: Geometry) => (g.type === "Polygon" ? [g.arcs] : g.arcs).flat(2);
  const needed = new Set([...keep].flatMap(i => rings(geometries[i]).map(id => id < 0 ? ~id : id)));
  const arcs: Arc[] = topo.arcs.map((raw,i) => {
    if (!needed.has(i)) return { points:new Float32Array(),box:emptyBox(),owners:[] };
    let x = 0, y = 0;
    const points = new Float32Array(raw.length*2), box = emptyBox();
    raw.forEach((p,i) => {
      x += p[0]; y += p[1];
      points[i*2] = x*sx+tx; points[i*2+1] = y*sy+ty;
      include(box,points[i*2],points[i*2+1]);
    });
    return { points,box,owners:[] };
  });
  const pieces = geometries.map((g,i): Piece => {
    const box = emptyBox(), shown = keep.has(i);
    if (shown) for (const id of rings(g)) {
      const arc = arcs[id < 0 ? ~id : id];
      include(box,arc.box[0],arc.box[1]); include(box,arc.box[2],arc.box[3]);
      if (!arc.owners.includes(i)) arc.owners.push(i);
    }
    return { box,shown,properties:g.properties! };
  });
  return {
    at:topo.at, topo, drops:[], arcs,pieces,
    remaining:{ arcs:[] }, bundles:[], changes:new Map()
  };
}

function pieceArea(era: Era, id: number): Area {
  const piece = era.pieces[id];
  if (!piece.shape) {
    const g = era.topo.objects.pieces.geometries[id];
    const shape = feature(era.topo,g as TopoPolygon<Properties>).geometry as { type: "Polygon"; coordinates: Polygon } | { type: "MultiPolygon"; coordinates: Polygon[] };
    piece.shape = area(shape.type === "Polygon" ? [shape.coordinates] : shape.coordinates);
  }
  return piece.shape;
}

function connect(a: Era, b: Era) {
  const dates = a.pieces.map(piece => piece.properties.d);
  // 県だけの地図でも、同じ場所は同じ日に消える
  const members = new Map<number, number[]>(), days = new Map<number, number>(), undated: number[] = [];
  a.pieces.forEach((piece,i) => {
    const x = piece.properties.x;
    if (x === undefined) return;
    const group = members.get(x);
    if (group) group.push(i); else members.set(x,[i]);
  });
  for (const [x,ids] of members) {
    const votes = new Map<number, number>();
    for (const id of ids) {
      const d = dates[id];
      if (d !== undefined) votes.set(d,(votes.get(d) ?? 0)+1);
    }
    if (!votes.size) {
      const start = b.pieces[x].properties.s;
      if (start !== undefined) days.set(x,start); else if (ids.length > 1) undated.push(x); else days.set(x,b.at);
      continue;
    }
    let at = b.at, most = 0;
    for (const [d,count] of votes) {
      if (count > most || count === most && d > at) { at = d; most = count; }
    }
    days.set(x,at);
  }
  undated.sort((x,y) => mixed(x)-mixed(y) || x-y);
  undated.forEach((x,j) => days.set(x,Math.floor(yearAtShare(a.at,b.at,(j+.5)/undated.length)*12)/12));
  // 次の名前に変わる日は、自分が無くなった日と、次の市町村ができた日の遅いほう（淀橋町は 1932 年に無くなり、新宿区は 1947 年にできた）
  a.pieces.forEach((piece,i) => {
    const x = piece.properties.x;
    a.changes.set(i,x === undefined ? b.at : Math.max(dates[i] ?? days.get(x)!,b.pieces[x].properties.s ?? 0));
  });
  const disappearing = new Map<number, Arc[]>();
  for (const arc of a.arcs) {
    if (arc.owners.length !== 2) continue;
    const [left,right] = arc.owners, x = a.pieces[left].properties.x;
    if (x === undefined || x !== a.pieces[right].properties.x) {
      a.remaining.arcs.push(arc);
      continue;
    }
    const ld = dates[left], rd = dates[right];
    const at = ld === undefined ? rd ?? days.get(x)! : rd === undefined ? ld : Math.max(ld,rd);
    const bundle = disappearing.get(at);
    if (bundle) bundle.push(arc); else disappearing.set(at,[arc]);
  }
  a.bundles = [...disappearing].sort(([x],[y]) => x-y).map(([at,arcs]) => ({ at,arcs }));
  // 数は、境目が消えて 1 つにつながった分だけ減らす。線と数がいつも合う
  const parent = a.pieces.map((_,i) => i);
  const root = (i: number): number => parent[i] === i ? i : (parent[i] = root(parent[i]));
  for (const { at,arcs } of a.bundles) for (const { owners } of arcs) {
    const [left,right] = owners.map(root);
    if (left !== right) { parent[left] = right; a.drops.push({ at,lost:1 }); }
  }
  // 海をはさんで境目の無いものは、それぞれの日に減らす
  for (const ids of members.values()) {
    const rest = [...new Set(ids.filter(i => a.pieces[i].shown).map(root))].map(i => a.changes.get(i)!).sort((x,y) => x-y);
    for (const at of rest.slice(0,-1)) a.drops.push({ at,lost:1 });
  }
}

export async function timeMap(
  host: HTMLElement, focus: string, signal: AbortSignal,
  onPick: (pick: { names: Name[]; now: number; pref: string } | null) => void,
  onLoad: (done: number, all: number) => void
): Promise<TimeMap> {
  signal.throwIfAborted();
  const urls = import.meta.glob<string>("./maps/time/*.json", { query:"?url", import:"default", eager:true });
  const paths = Object.keys(urls).sort((a,b) => Number(a.split("/").pop()!.slice(0,-5))-Number(b.split("/").pop()!.slice(0,-5)));
  let loaded = 0;
  const files = await Promise.all(paths.map(async path => {
    const response = await fetch(urls[path],{ signal });
    if (!response.ok) throw Error("map");
    const file = await response.json() as MapFile;
    onLoad(++loaded,paths.length);
    return file;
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
  const lakes = (await Promise.all(["1920","2026"].map(year => lakePath(year,[mx,my,k],[1000,1000])))).map(d => new Path2D(d));
  signal.throwIfAborted();
  const eras = converted.map((topo,i) => decode(topo,keeps[i])), last = eras.at(-1)!;
  for (let i = 0; i < eras.length-1; i++) connect(eras[i],eras[i+1]);
  last.remaining.arcs = last.arcs.filter(arc => arc.owners.length === 2);
  const finalTopo = converted.at(-1)!, finalGeometries = finalTopo.objects.pieces.geometries;
  const prefCodes = [...new Set(finalGeometries.map(g => g.properties!.p!))].sort();
  const prefAreas = new Map<string, Area>();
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
  const palette = { near:css("near"), nearLine:css("near-line"), lake:css("lake"), plate:css("plate"), edge:css("edge"), white:css("white"), accent:css("accent"), colors:colors.map((_,i) => css("c"+i)) };
  const canvases = Array.from({ length:5 }, (_,i) => {
    const canvas = document.createElement("canvas");
    canvas.className = "time-canvas";
    if (i === 4) {
      canvas.tabIndex = 0;
      canvas.setAttribute("role","application");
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
  let picked: { ids: number[]; names: Name[]; positions: number[]; pref: string } | null = null;
  let selectedEra = -1, selectedPiece = -1, reported = -1;
  let selectedPref = "";
  let cacheScale = 0, cacheBox: Rect = emptyBox();
  let linePaths = new WeakMap<Lines, Path2D>(), areaPaths = new WeakMap<Area, Path2D>();

  const extent = (): [Point,Point] => [[0,0],[width,height]];
  const center = (box: Rect): Point => [(box[0]+box[2])/2,(box[1]+box[3])/2];
  const centered = (scale: number, [x,y]: Point) => zoomIdentity.translate(width/2,height/2).scale(scale).translate(-x,-y);
  const fit = (box: Rect) => centered(.88*Math.min(width/(box[2]-box[0]),height/(box[3]-box[1])),center(box));
  const nationalBox = around?.box ?? emptyBox();
  if (!around) for (const piece of last.pieces) {
    include(nationalBox,piece.box[0],piece.box[1]); include(nationalBox,piece.box[2],piece.box[3]);
  }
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
  const landOf = (era: Era) => era.land ??= area(merge(era.topo,era.topo.objects.pieces.geometries.filter((_,i) => era.pieces[i].shown)).coordinates as Polygon[]);
  // ダム湖は、最後の年の地図にだけ描く
  function drawLakes(ctx: CanvasRenderingContext2D, era: Era) {
    const path = lakes[era === last ? 1 : 0];
    ctx.fillStyle = palette.lake; ctx.fill(path,"evenodd");
    stroke(ctx,path,palette.edge,.6*Math.max(.35,Math.min(1,transform.k/.7)),.5);
  }
  function drawLand(index: number, era: Era) {
    const land = landOf(era);
    const lakes = era.lakes ??= area(land.polygons.flatMap(rings => rings.slice(1).map(ring => [ring])));
    const ctx = clear(index), path = areaPath(land);
    const thin = Math.max(.35,Math.min(1,transform.k/.7));
    if (around && !index) {
      ctx.fillStyle = palette.near; ctx.fill(areaPath(around),"evenodd");
      stroke(ctx,areaPath(around),palette.nearLine,thin);
      drawLakes(ctx,era);
    }
    if (!index) { // 2 枚目にも付けると、重なって濃くなる
      stroke(ctx,path,palette.white,18*thin,.2);
      stroke(ctx,path,palette.white,9*thin,.4);
    }
    // 湖の中まで白くなるので、穴は抜いて海の色を見せる
    ctx.globalCompositeOperation = "destination-out"; ctx.fill(areaPath(lakes)); ctx.globalCompositeOperation = "source-over";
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
    drawLakes(ctx,era);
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
    if (selectedPref) stroke(ctx,areaPath(prefAreas.get(selectedPref)!),palette.accent,2.5);
    else if (selectedPiece >= 0) stroke(ctx,areaPath(pieceArea(eras[selectedEra],selectedPiece)),palette.accent,2.5);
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
    const change = eras[pair].changes.get(ids[pair]) ?? eras[pair+1].at;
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
  function reveal(point: Point) {
    if (!inside(viewport(),point)) surface.call(behavior.transform,centered(transform.k,point));
  }
  function pick(point: Point) {
    selectedPref = "";
    const ids = eras.map(era => era.pieces.findIndex((piece,i) => piece.shown && inside(piece.box,point) && contains(pieceArea(era,i).polygons,point)));
    const index = pickEra(ids);
    reported = -1;
    if (ids[index] < 0) picked = null;
    else {
      const names: Name[] = [], positions: number[] = [];
      eras.forEach((era,i) => {
        const name = era.pieces[ids[i]]?.properties.n ?? "";
        const prev = eras[i-1], before = prev?.pieces[ids[i-1]]?.properties;
        // 年は、次の名前になった日が分かるときだけ出す：次の市町村ができた日が分かる、前からあった所に入った、仲間でいちばん遅く無くなった
        const mates = before?.d === undefined || before.x === undefined ? [] : prev.pieces.filter(p => p.properties.x === before.x).map(p => p.properties);
        const sure = era.pieces[ids[i]]?.properties.s !== undefined || mates.some(p => p.n === name) || mates.length > 0 && mates.every(p => (p.d ?? 0) <= before!.d!);
        const from = !name ? null : !i ? Math.floor(era.at) : sure ? Math.floor(prev.changes.get(ids[i-1]) ?? era.at) : null;
        if (!names.length || names.at(-1)!.name !== name) names.push({ name,from });
        positions.push(names.length-1);
      });
      picked = { ids,names,positions,pref:last.pieces[ids.at(-1)!]?.properties.p ?? "" };
    }
    updateSelection(true); drawSelection();
  }
  top.addEventListener("click", event => {
    if (event.defaultPrevented) return;
    const rect = top.getBoundingClientRect();
    pick(transform.invert([(event.clientX-rect.left)*width/rect.width,(event.clientY-rect.top)*height/rect.height]));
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
  // 先の年の陸の形を、再生が届く前に少しずつ作っておく（その場で作ると 1 コマ止まる）
  (function prepare(i: number) {
    if (signal.aborted || i >= eras.length) return;
    landOf(eras[i]); setTimeout(prepare,40,i+1);
  })(1);

  return {
    years:eras.map(era => era.at), start:eras[0].at, end:last.at, canvas:top,
    step(delta) {
      if (signal.aborted) return "";
      if (focus === "japan") {
        const current = prefCodes.indexOf(selectedPref);
        const index = current < 0 ? delta === 1 ? 0 : prefCodes.length-1 : (current+delta+prefCodes.length)%prefCodes.length;
        const code = prefCodes[index];
        let outline = prefAreas.get(code);
        if (!outline) {
          outline = area(merge(finalTopo,finalGeometries.filter(g => g.properties!.p === code)).coordinates as Polygon[]);
          prefAreas.set(code,outline);
        }
        picked = null; selectedEra = -1; selectedPiece = -1; reported = -1;
        selectedPref = code;
        if (!overlaps(outline.box,viewport())) reveal(center(outline.box));
        drawSelection();
        return code;
      }
      const era = eras[pair], ids = era.pieces.flatMap((piece,i) => piece.shown ? [i] : []);
      if (!ids.length) return "";
      const current = ids.indexOf(picked?.ids[pair] ?? -1);
      // 合併してもう同じ市町村になったものは飛ばす
      const merged = (i: number) => year >= era.changes.get(i)! ? "x"+era.pieces[i].properties.x : String(i);
      let index = current < 0 ? delta === 1 ? 0 : ids.length-1 : (current+delta+ids.length)%ids.length;
      if (current >= 0) for (let n = 0; n < ids.length && merged(ids[index]) === merged(ids[current]); n++) index = (index+delta+ids.length)%ids.length;
      const point = shape(pieceArea(era,ids[index]).polygons).center;
      reveal(point); pick(point);
      return "";
    },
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
      picked = null; selectedPref = ""; reported = -1; updateSelection(true); drawSelection();
    }
  };
}
