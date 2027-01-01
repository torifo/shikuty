import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { geoPath } from "d3";
import { feature, neighbors } from "topojson-client";
import { arrange, chooseLabelBoxes, clearFit, cleanGroups, cleanLoose, stickGap, contains, direction, farArea, formatTime, milliseconds, nearArea, neighbor, placement, reading, sample, shape, shareText, type Point, type Polygon } from "./rules.ts";
import { cropCity, decodeMap, isWards, prefOf } from "./maps.ts";
import { WARD_CITIES } from "./ward-cities.ts";
import { advance, countAt, share, yearAtShare } from "./time-rules.ts";
import { best, cleared, configure, conquest, finish, progress, quizBest, quizDone, save, saved, savedLevel, settings, unlocked } from "./store.ts";
import { areaSets, type Areas } from "./areas.ts";

test("配置判定は画面上の距離・難易度・形・地図の外を区別する", () => {
  for (const [level, limits] of [["easy",[16,16,24,36,75]],["normal",[12,12,18,24,54]],["hard",[9,9,12,14,30]]] as const) {
    for (const [i,side] of [5,20,40,60,300].entries()) {
      assert.equal(placement("drag",level,[limits[i],0],side,false,true),"correct");
      assert.equal(placement("drag",level,[limits[i],1],side,true,true),"loose");
      assert.equal(placement("tap",level,[16,0],side,false,true),side < 24 ? "correct" : "loose");
      assert.equal(placement("tap",level,[16,1],side,false,true),"loose");
      assert.equal(placement("tap",level,[100,100],side,true,true),"correct");
    }
    assert.equal(placement("tap",level,[8,0],24,false,true),"correct");
    assert.equal(placement("tap",level,[9,0],24,false,true),"loose");
    for (const mode of ["drag","tap"] as const) assert.equal(placement(mode,level,[0,0],5,true,false),"cancel");
  }
});

test("地名は優先順に各組から一つだけ採り、重なれば次の候補を試す", () => {
  const first = {left:0,top:0,right:20,bottom:10};
  const group = {left:10,top:10,right:30,bottom:25};
  const overlap = {left:15,top:5,right:25,bottom:15};
  const piece = {left:30,top:0,right:45,bottom:25};
  assert.deepEqual(chooseLabelBoxes([[first],[overlap,group],[group,overlap],[],[overlap,piece,first]]),[first,group,piece]);
});

test("地図の座標系で八方位を返し、時計は時間の桁を繰り上げる", () => {
  for (const [x,y,value] of [[1,0,"東"],[1,1,"南東"],[0,1,"南"],[-1,1,"南西"],[-1,0,"西"],[-1,-1,"北西"],[0,-1,"北"],[1,-1,"北東"]] as const)
    assert.equal(direction([x,y]),value);
  assert.deepEqual(["2600ms","2.6s"," .18s"].map(milliseconds),[2600,2600,180]);
  assert.deepEqual([0,59,60,3599,3600,36009].map(formatTime),["0:00","0:59","1:00","59:59","1:00:00","10:00:09"]);
  assert.equal(reading(" ﾔﾏｶﾞﾀ市 "), "やまがた市");
});

test("本島の内部に中心を置き、穴と小島を区別する", () => {
  const island: Polygon = [[[0,0],[12,0],[12,12],[0,12],[0,0]],[[3,3],[3,9],[9,9],[9,3],[3,3]]];
  const rock: Polygon = [[[100,1],[101,1],[101,2],[100,1]]];
  const m = shape([rock,island]);
  assert.equal(m.width,12); assert.equal(m.thumbnail.length,1);
  assert.deepEqual(m.labelPoints[0],m.center);
  assert.equal(m.labelPoints.length,6);
  for (const point of m.labelPoints) assert.ok(contains([island],point));
  assert.ok(contains([island],m.center)); assert.ok(!contains([island],[6,6]));
});

test("トレイの並べ替えは元の配列と ID を保つ", () => {
  const pieces = [{id:"a",yomi:"い",center:[0,2]},{id:"b",yomi:"う",center:[0,1]},{id:"c",yomi:"あ",center:[0,3]}] as Parameters<typeof arrange>[0];
  assert.deepEqual(arrange(pieces,"easy"),["b","a","c"]);
  assert.deepEqual(arrange(pieces,"normal"),["c","a","b"]);
  assert.deepEqual(arrange(pieces,"hard").sort(),["a","b","c"]);
  assert.deepEqual(pieces.map(p => p.id),["a","b","c"]);
});

test("抜いたピースのとなりは後ろ、無ければ前。1枚ずつのときは先頭へ回る", () => {
  const order = ["a","b","c","d","e"];
  assert.equal(neighbor(order,"b",new Set(["a","c","e"])),"c");
  assert.equal(neighbor(order,"e",new Set(["a","c"])),"c"); // いちばん後ろを抜いても先頭へ飛ばない
  assert.equal(neighbor(order,"e",new Set(["a","c"]),true),"a");
  assert.equal(neighbor(order,"b",new Set(["b","d"]),true),"d");
  assert.equal(neighbor(order,"c",new Set(["c"])),undefined);
  assert.equal(neighbor(order,"c",new Set(["c"]),true),undefined);
});

test("場所当てクイズ：重ならずに出題し、いちばん多い正解数だけを残し、制覇には数えない", () => {
  const items = Array.from({length:77},(_,i) => i);
  for (let i = 0; i < 50; i++) { const picked = sample(items,10); assert.equal(new Set(picked).size,10); assert.ok(picked.every(n => items.includes(n))); }
  assert.deepEqual(sample([1,2,3],10).sort(),[1,2,3]); assert.deepEqual(sample([],10),[]);
  assert.deepEqual(sample(["a","b","c"],2,() => .999),["c","b"]); assert.equal(items.length,77);
  const before = JSON.stringify(conquest("2026"));
  assert.equal(quizBest("2026","pref-20"),null); assert.equal(quizDone("2026","pref-20",0),false);
  assert.equal(quizDone("2026","pref-20",7),true); assert.equal(quizDone("2026","pref-20",7),false); assert.equal(quizDone("2026","pref-20",6),false);
  assert.equal(quizBest("2026","pref-20"),7); assert.equal(quizBest("2026","ward-14100"),null);
  assert.equal(JSON.stringify(conquest("2026")),before); assert.equal(best("2026","pref-20","easy"),null);
});

test("ヒントの範囲：NORMAL は正解ととなり、HARD は正解を含まない遠い側の半分", () => {
  // 0-1-2-3-4 が東西に並び、5 は 4 の先の離島（となりなし）
  const centers: Point[] = [[0,0],[1,0],[2,0],[3,0],[4,0],[9,0]], near = [[1],[0,2],[1,3],[2,4],[3],[]];
  assert.deepEqual(nearArea(centers,near,2).sort(),[0,1,2,3]); // となり 2 つ＋近い順に足して 4 つ
  assert.deepEqual(nearArea(centers,near,2,3).sort(),[1,2,3]);
  assert.deepEqual(nearArea(centers,near,5,2).sort(),[4,5]); // 離島は近いピースを足す
  for (const i of [0,2,5]) for (const r of [0,.5,.99]) {
    const far = farArea(centers,near,i,() => r);
    assert.ok(!far.includes(i)); assert.ok(far.length >= 2 && far.length <= 3);
  }
  assert.deepEqual(farArea(centers,near,0,() => 0).sort(),[3,4,5]); // となり 1 を中心に、遠い側の半分
  assert.deepEqual(farArea([[0,0],[1,0]],[[1],[0]],0,() => 0),[1]); // 2 ピースの「今の市」でも空にしない
  assert.deepEqual(farArea([[0,0],[2,0],[1,0]],[[2],[2],[0,1]],0,() => 0),[1]);
  assert.deepEqual(farArea([[0,0]],[[]],0),[]);
});

test("正しい場所がボタンに隠れる地図だけ、ずらすか小さくして収める",() => {
  const frame = [0,0,100,100], size: [number,number] = [400,400], box = [0,340,200,400]; // 左下のボタン
  const at = (f: ReturnType<typeof clearFit>, [x,y]: number[]) => [f.ox+x*f.fit,f.oy+y*f.fit];
  const plain = clearFit([[50,50]],frame,size,.84,[box]);
  assert.deepEqual([plain.fit,at(plain,[50,50])],[.84*4,[200,200]]); // 隠れなければ、まん中のまま動かさない
  assert.deepEqual(clearFit([[10,99]],frame,size,.84,[]),{fit:.84*4,ox:32,oy:32}); // ボタンが無ければ同じ
  for (const points of [[[10,95]],[[10,99],[50,0]],[[2,99],[98,99],[50,1]]] as [number,number][][]) {
    const f = clearFit(points,frame,size,.84,[box,[260,340,400,400]]);
    for (const p of points) { const [x,y] = at(f,p); assert.ok(x > 0 && x < 400 && y > 0 && y < 334,String([x,y])); }
    const [l,t] = at(f,[0,0]), [r,b] = at(f,[100,100]); assert.ok(l >= 11.9 && t >= 11.9 && r <= 388.1 && b <= 400,String([l,t,r,b])); // 枠は画面の中
  }
});

test("年・地図・難易度ごとに再開し、完成後は最短の記録を残す", () => {
  const values = new Map<string,string>();
  Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{
    setItem:(k:string,v:string)=>values.set(k,v), getItem:(k:string)=>values.get(k) ?? null, removeItem:(k:string)=>values.delete(k)
  }});
  const Y = "2026", map = "pref-06", level = "hard", game = {order:["b","a","c"],placed:["a"],loose:{b:[1,2]},seconds:62.375,hints:2};
  assert.deepEqual(settings(),{year:"",map:"japan",level:"normal",kana:false,introduced:false,limit:0,turn:false});
  assert.equal(savedLevel(),null);
  values.set("shikuty:settings","{"); assert.equal(savedLevel(),null);
  values.set("shikuty:settings",JSON.stringify({level:"bad"})); assert.equal(savedLevel(),null);
  configure({limit:10,turn:true}); assert.deepEqual([settings().limit,settings().turn],[10,true]);
  configure({limit:7 as 10}); assert.equal(settings().limit,0);
  configure({level:"easy"}); assert.equal(settings().level,"easy");
  configure({map,level,kana:true}); assert.equal(settings().kana,true); assert.equal(savedLevel(),"hard");
  save(Y,map,level,game); assert.deepEqual(progress(Y,map,level,["a","b","c"]),game);
  const before = saved(Y,map,level); save(Y,map,level,{...game,seconds:99}); assert.equal(saved(Y,map,level),before); // 時間だけの違いは、別のタブで進んだと見ない
  save(Y,map,level,{...game,hints:3}); assert.notEqual(saved(Y,map,level),before); save(Y,map,level,game);
  assert.equal(progress(Y,map,"easy"),null); assert.equal(progress(Y,map,level,["a","c"]),null);
  const gameKey = [...values.keys()].find(k => k.includes("game:"))!;
  const empty = {...game,placed:[],loose:{}};
  save(Y,map,level,empty); assert.equal(values.has(gameKey),false);
  values.set(gameKey,JSON.stringify(empty));
  assert.equal(progress(Y,map,level),null); assert.equal(values.has(gameKey),false);
  save(Y,map,level,{...game,placed:[]}); assert.equal(progress(Y,map,level)?.placed.length,0);
  // 制限時間（秒）と、時間切れのあとも続けた印を保つ。おかしな値は捨てる
  const timed = {...game,limit:300,extra:true};
  save(Y,map,level,timed); assert.deepEqual(progress(Y,map,level),timed);
  save(Y,map,level,{...game,limit:-5,extra:"yes"} as unknown as typeof game); assert.deepEqual(progress(Y,map,level),game);
  // 古い保存（置きっぱなしが無い・まちがいがある）も読める
  values.set(gameKey,JSON.stringify({order:["b","a"],placed:["a"],seconds:3,hints:0,mistakes:4}));
  assert.deepEqual(progress(Y,map,level),{order:["b","a"],placed:["a"],loose:{},seconds:3,hints:0});
  save(Y,map,level,game);
  assert.ok([...values.keys()].every(k=>k.startsWith("shikuty:")));
  save(Y,map,level,game);
  assert.ok(finish(Y,map,level,90)); assert.equal(progress(Y,map,level),null);
  assert.ok(!finish(Y,map,level,91)); assert.ok(finish(Y,map,level,62));
  assert.equal(best(Y,map,level),62); assert.equal(cleared(Y,map),3);
  // 都道府県は完成が 1 つでもあれば制覇。地方は県が全部そろうか、地方の地図の完成で制覇
  for (const code of ["02","03","04","05","06"]) finish(Y,"pref-"+code,"hard",50);
  assert.deepEqual(conquest(Y).regions[1],{id:2,name:"東北",count:5,total:6,conquered:false});
  finish(Y,"region-2","easy",50);
  assert.deepEqual(conquest(Y).regions[1],{id:2,name:"東北",count:6,total:6,conquered:true});
  assert.equal(conquest(Y).prefectures,6);
  save(Y,map,level,{...game,order:["a","a"]}); assert.equal(progress(Y,map,level),null);
  const key = [...values.keys()].find(k=>k.includes("game:"))!;
  values.set(key,"{"); assert.equal(progress(Y,map,level),null);
  Reflect.deleteProperty(globalThis,"localStorage");
});

test("年が違えば記録は別で、設定は共通。年のない頃の 2026 の保存も読める", () => {
  const values = new Map<string,string>();
  Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{
    setItem:(k:string,v:string)=>values.set(k,v), getItem:(k:string)=>values.get(k) ?? null, removeItem:(k:string)=>values.delete(k)
  }});
  const game = {order:["a","b"],placed:["a"],seconds:9,hints:0,loose:{}};
  // v1.2.0 までの保存（年は 2026 だけで、設定も 2026 の中にあった）
  values.set("shikuty:2026:settings",JSON.stringify({map:"pref-06",level:"hard",kana:true,introduced:true}));
  values.set("shikuty:2026:game:japan:easy",JSON.stringify(game)); values.set("shikuty:2026:best:japan:easy","77");
  assert.equal(savedLevel(),"hard");
  assert.deepEqual(settings(),{year:"",map:"pref-06",level:"hard",kana:true,introduced:true,limit:0,turn:false});
  assert.deepEqual(progress("2026","japan","easy"),game); assert.equal(best("2026","japan","easy"),77);
  assert.equal(best("2000","japan","easy"),null); assert.equal(progress("2000","japan","easy"),null);
  finish("2000","japan","easy",30);
  assert.equal(best("2000","japan","easy"),30); assert.equal(best("2026","japan","easy"),77);
  assert.equal(cleared("2000","japan"),1); assert.equal(conquest("2026").prefectures,0);
  // 解放：全国の完成で天気予報の地域、1 つの年の 47 都道府県で細かい地域。地方の地図の完成は、その県を全部数える
  assert.deepEqual(unlocked(["2000","2026"]),{forecast:true,local:false,left:47});
  assert.deepEqual(unlocked(["1950"]),{forecast:false,local:false,left:47});
  for (let i = 1; i <= 7; i++) finish("2026","region-"+i,"easy",50);
  assert.deepEqual(unlocked(["2000","2026"]),{forecast:true,local:false,left:8});
  finish("2026","region-8","hard",50);
  assert.deepEqual(unlocked(["2026"]),{forecast:true,local:true,left:0});
  // 年を選ぶと、ほかの設定を保ったまま共通の設定に書く
  configure({year:"2000"});
  assert.deepEqual(settings(),{year:"2000",map:"pref-06",level:"hard",kana:true,introduced:true,limit:0,turn:false});
  assert.equal(values.get("shikuty:2026:settings"),JSON.stringify({map:"pref-06",level:"hard",kana:true,introduced:true}));
  Reflect.deleteProperty(globalThis,"localStorage");
});

test("保存された置きっぱなしは、持ち主・数値・地図の近くを満たすものだけ残す", () => {
  const order = new Set(["a","b","c","d","e"]);
  const raw = {a:[10,20],b:["1",2],c:[Infinity,0],d:[5000,0],e:[1,2,3],z:[1,1],f:[0,0]};
  assert.deepEqual(cleanLoose(raw,order,["f"],[100,100]),{a:[10,20]});
  assert.deepEqual(cleanLoose({a:[450,-50]},order,[],[100,100]),{});
  assert.deepEqual(cleanLoose({a:[399,-299]},order,[],[100,100]),{a:[399,-299]});
  assert.deepEqual(cleanLoose(null,order,[]),{}); assert.deepEqual(cleanLoose([[1,1]],order,[]),{});
});

test("ストレージへアクセスできないときも遊んで再開できる", () => {
  Object.defineProperty(globalThis,"localStorage",{configurable:true,get(){ throw Error("denied"); }});
  const game = {order:["a","b"],placed:["a"],seconds:9,hints:0,loose:{}};
  save("2026","japan","normal",game); assert.deepEqual(progress("2026","japan","normal"),game);
  assert.ok(finish("2026","japan","normal",10)); assert.equal(best("2026","japan","normal"),10); assert.equal(progress("2026","japan","normal"),null);
  Reflect.deleteProperty(globalThis,"localStorage");
});

test("今の市を切り出すと、昔の市町村の位置を保ち、ほかはまわりの陸地に移る", () => {
  const topo: Parameters<typeof cropCity>[0] = {
    type:"Topology", view:[100,100], merc:[100,200,2], groups:[], insets:[],
    transform:{scale:[2,2],translate:[4,8]},
    arcs:[10,20,30].map(x=>[[x,20],[10,0],[0,10],[-10,0],[0,-10]]),
    objects:{
      pieces:{type:"GeometryCollection",geometries:["甲町","乙村","丙町"].map((name,i)=>({
        type:"Polygon",arcs:[[i]],properties:{id:String(i),name,yomi:name,c:i,to:i<2?"06203":"06204"}
      }))},
      context:{type:"GeometryCollection",geometries:[]}
    }
  };
  const original = structuredClone(topo);
  const city = cropCity(topo,"06203","鶴岡市");
  const { pieces, context } = city.objects;
  assert.equal(pieces.geometries.length,2);
  assert.deepEqual(pieces.geometries.map(g=>g.properties!.id),["0","1"]);
  assert.equal(Math.max(...city.view),1000);
  assert.deepEqual(geoPath().bounds(feature(city,pieces)),[[0,0],city.view]);
  assert.equal(context.geometries.length,1);
  assert.deepEqual(geoPath().bounds(feature(city,context)),[[1000,0],[1500,500]]);
  const [mx,my,k] = city.merc;
  assert.deepEqual([mx,my],[112,176]);
  assert.deepEqual([mx+city.view[0]/k,my-city.view[1]/k],[132,166]);
  assert.deepEqual(topo,original);
});

test("全国・8地方・47都道府県・政令市の区のカタログ、地名、中心点、隣接色を点検する", t => {
  const dir = new URL("./maps/2026/",import.meta.url);
  const json = (file:string) => JSON.parse(readFileSync(new URL(file+".json",dir),"utf8"));
  const catalog = json("catalog");
  const files = readdirSync(dir).filter(f=>f !== "catalog.json" && f !== "era.json" && f.endsWith(".json")).sort();
  assert.equal(files.length,77);
  assert.equal(Object.hasOwn(catalog,"home"),false);
  const home = decodeMap(json("home"),"home");
  assert.equal(home.insets.length,1);
  assert.deepEqual(Object.keys(home.insets[0]),["box"]);
  assert.deepEqual(home.frame,[0,0,...home.view]);
  assert.deepEqual(files,["home",...Object.keys(catalog)].map(key=>key+".json").sort());
  let pairs = 0, distinct = 0;
  for (const key of Object.keys(catalog)) {
    const map = json(key), geometries = map.objects.pieces.geometries;
    assert.equal(geometries.length,catalog[key],key);
    assert.equal(new Set(geometries.map(g=>g.properties.id)).size,geometries.length,key);
    const decoded = decodeMap(map,key);
    assert.deepEqual(decoded.insets,[],key);
    if (["pref-13","pref-46","pref-47","region-3","region-8"].includes(key)) {
      assert.deepEqual(decoded.frame,map.frame);
      const [x,y,w,h] = decoded.frame;
      assert.ok(x>=0 && y>=0 && w>0 && h>0 && x+w<=map.view[0]+1e-8 && y+h<=map.view[1]+1e-8,key);
      assert.equal(Math.max(w,h),1000);
    } else {
      assert.equal(map.frame,undefined,key);
      assert.deepEqual(decoded.frame,[0,0,...map.view]);
    }
    assert.ok(decoded.plate && decoded.slots,key);
    if (key === "japan") {
      const easy = arrange(decoded.pieces,"easy");
      assert.equal(easy[0],"01"); assert.equal(easy.at(-1),"47");
    }
    assert.equal(decoded.pieces.length,catalog[key]);
    const adjacent = neighbors(geometries);
    for (const [i,g] of geometries.entries()) {
      const p = g.properties;
      assert.ok(p.name.trim() && p.yomi.trim(),key+" "+p.id);
      assert.ok(Number.isInteger(p.c) && p.c>=0 && p.c<=4);
      const piece = decoded.pieces[i];
      assert.ok(piece.d && piece.thumb && piece.id === p.id);
      assert.ok(contains(piece.polygons,piece.center),key+" "+p.id+" center");
      for (const j of adjacent[i]) if (i<j) { pairs++; if (p.c !== geometries[j].properties.c) distinct++; }
    }
  }
  t.diagnostic(`すべての地図の異色の隣接ペア ${distinct}/${pairs}（${(distinct/pairs*100).toFixed(2)}%）、同色 ${pairs-distinct} 組`);
  assert.ok(pairs > 0);
  assert.equal(distinct,pairs);
});

test("政令市の区の地図は、20 市 171 区を漏らさず、県の地図のその市と同じ場所・同じ広さになる", () => {
  const json = (file: string) => JSON.parse(readFileSync(new URL(`./maps/2026/${file}.json`,import.meta.url),"utf8")), path = geoPath();
  const catalog = json("catalog"), keys = Object.keys(catalog).filter(isWards);
  assert.deepEqual(keys.sort(),Object.keys(WARD_CITIES).map(code => "ward-"+code).sort());
  assert.equal(keys.reduce((n,key) => n+catalog[key],0),171);
  for (const key of keys) {
    const code = key.slice(5), map = json(key), pref = json(prefOf(key)), city = pref.objects.pieces.geometries.find((g: any) => g.properties.id === code);
    assert.equal(city.properties.name,WARD_CITIES[code]);
    for (const { properties: p } of map.objects.pieces.geometries) {
      assert.match(p.name,/区$/); assert.match(p.yomi,/^[ぁ-ん]+く$/); assert.ok(p.id.startsWith(code.slice(0,3)) && p.id > code,p.id);
    }
    // Web メルカトルに戻して比べる
    const measure = (topo: any, shapes: any) => {
      const [mx,my,k] = topo.merc, f = feature(topo,shapes) as any, [x,y] = path.centroid(f), area = path.area(f)/k**2;
      return { area, center:[mx+x/k,my-y/k], side:Math.sqrt(area) };
    };
    const a = measure(map,map.objects.pieces), b = measure(pref,city);
    assert.ok(Math.abs(a.area/b.area-1) < .01,`${WARD_CITIES[code]} の広さ ${a.area/b.area}`);
    assert.ok(Math.hypot(a.center[0]-b.center[0],a.center[1]-b.center[1])/b.side < .01,`${WARD_CITIES[code]} の場所`);
  }
});

test("置きっぱなしのピースどうしは、正しい並びの近くでくっつく", () => {
  // a・b・c が横に並ぶ地図（中心は 0・10・20）。c は b の隣だが a の隣ではない
  const center = (id: string): Point => ({a:[0,0],b:[10,0],c:[20,0]} as Record<string,Point>)[id];
  const near = (id: string) => ({a:["b"],b:["a","c"],c:["b"]} as Record<string,string[]>)[id];
  const close = (gap: Point) => Math.hypot(...gap) <= 2;
  assert.deepEqual(stickGap(["a"],{a:[100,100],b:[111,101]},center,near,close),{gap:[1,1],other:"b"});
  assert.equal(stickGap(["a"],{a:[100,100],b:[115,100]},center,near,close),null); // 遠い
  assert.equal(stickGap(["a"],{a:[100,100],c:[120,100]},center,near,close),null); // 隣どうしでない
  assert.equal(stickGap(["a","b"],{a:[100,100],b:[110,100]},center,near,close),null); // 同じ塊の中は数えない
  assert.deepEqual(stickGap(["a","b"],{a:[100,100],b:[110,100],c:[119.5,100]},center,near,close),{gap:[-.5,0],other:"c"});
  // 記録の塊は、置きっぱなしのピースだけ・2 枚以上・重ならないものを残す
  assert.deepEqual(cleanGroups([["a","b"],["b","c"],["c"],"x",[1,"d","d"]],{a:[0,0],b:[1,1],c:[2,2],d:[3,3]}),[["a","b"]]);
  assert.deepEqual(cleanGroups(undefined,{a:[0,0]}),[]);
});

test("時代を追う：数・消える年・再生の進み方", () => {
  assert.equal(countAt(1920),12315);
  assert.equal(countAt(2026),1718);
  assert.equal(Math.round(countAt(1950.8)),10480);
  for (const value of [0.1,.5,.9]) assert.ok(Math.abs(share(1950.75,2000.75,yearAtShare(1950.75,2000.75,value))-value) < .001);
  assert.ok(share(1950.75,2000.75,1962) > .9); // 昭和の大合併のうちに、ほとんど消える
  let year = 1920, seconds = 0;
  while (year < 2026 && seconds < 60) { const next = advance(year,1/60,2026); assert.ok(next > year); year = next; seconds += 1/60; }
  assert.equal(year,2026);
  assert.ok(seconds > 15 && seconds < 23,String(seconds));
});

test("都道府県ランキングの数は遊ぶ地図と時代を追うの地図に合う", () => {
  const read = (path: string) => JSON.parse(readFileSync(new URL(path,import.meta.url),"utf8"));
  const rank: Record<string,[number,number]> = read("./maps/ranking.json"), catalog = read("./maps/2026/catalog.json");
  assert.equal(Object.keys(rank).length,47);
  for (const [code,[then,now]] of Object.entries(rank)) { assert.equal(now,catalog["pref-"+code],code); assert.ok(then >= now,code); }
  const oldest = read("./maps/time/1920.json").objects.pieces.geometries.length, total = Object.values(rank).reduce((n,[then]) => n+then,0);
  assert.ok(total <= oldest && total >= oldest-5); // つながらない数か所（小笠原島庁）を除いて全部数えている
});

test("地域の分け方は、どの年の都道府県の地図でもピースを 1 つも漏らさず、重ねない", () => {
  const read = (path: string) => JSON.parse(readFileSync(new URL(path,import.meta.url),"utf8"));
  const all: Areas = read("./maps/areas.json"), both = {forecast:true,local:true};
  for (const year of ["1950","2000","2026"]) for (const code of Object.keys(all)) {
    const pieces = read(`./maps/${year}/pref-${code}.json`).objects.pieces.geometries.map((g: any) => g.properties);
    const sets = areaSets(all,"pref-"+code,pieces,both);
    if (year === "2026") assert.deepEqual(sets.map(s => s.name),code === "27" || code === "37" ? ["細かい地域"] : ["天気予報の地域","細かい地域"],code);
    for (const s of sets) {
      const ids = s.groups.flatMap(g => [...g.ids]);
      assert.equal(ids.length,pieces.length,`${year} ${code} ${s.name}`); assert.equal(new Set(ids).size,pieces.length);
    }
  }
  assert.deepEqual(areaSets(all,"pref-14",[],{forecast:false,local:false}),[]); assert.deepEqual(areaSets(all,"region-3",[],both),[]);
});

test("時代を追う：年ごとの地図は次の年の地図へつながる", () => {
  const folder = new URL("./maps/time/",import.meta.url);
  const files = readdirSync(folder).sort().map(name => JSON.parse(readFileSync(new URL(name,folder),"utf8")));
  assert.ok(files.length > 1);
  // 1920年の版は、別々の町村に同じコードが入っている。まとめずに 1 つずつのピースにする
  const oldest = files[0].objects.pieces.geometries.map((g: any) => g.properties.n);
  for (const name of ["淀橋町","四谷区","牛込区","落合村","渋谷町","千駄ヶ谷町","代々幡町"]) assert.ok(oldest.includes(name),name);
  files.forEach((file,i) => {
    const pieces = file.objects.pieces.geometries, next = files[i+1];
    assert.ok(pieces.every((g: any) => g.properties.n));
    if (next) {
      assert.ok(file.at < next.at);
      const linked = pieces.filter((g: any) => g.properties.x !== undefined);
      assert.ok(linked.length >= pieces.length-5);
      assert.ok(linked.every((g: any) => g.properties.x < next.objects.pieces.geometries.length));
    } else {
      assert.ok(pieces.every((g: any) => /^\d\d$/.test(g.properties.p) && g.properties.c >= 0 && g.properties.c <= 4));
      assert.equal(Object.keys(file.frames).filter(key => key.startsWith("pref-")).length,47);
    }
  });
});

test("結果を送る文は、市では昔の市町村の数、ほかではピースの数と年を書く", () => {
  assert.equal(shareText({city:true,name:"岡山市",year:"1950",count:70,seconds:754}),"いまの岡山市は、1950年に70の市町村でした\n昔の町や村のピースで組みました（12分34秒）\n\nあなたの地元は、いくつでしたか");
  assert.equal(shareText({city:false,name:"長野県",year:"",count:77,seconds:65}),"長野県を、77ピースで組みました（1分5秒）");
  assert.equal(shareText({city:false,name:"長野県",year:"1950",count:382,seconds:3600}),"1950年の長野県を、382ピースで組みました（1時間0分0秒）");
});
