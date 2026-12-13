import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { neighbors } from "topojson-client";
import { arrange, contains, direction, formatTime, milliseconds, placement, reading, shape, type Polygon } from "./rules.ts";
import { decodeMap, MAP_YEAR } from "./maps.ts";
import { best, cleared, configure, finish, progress, save, settings } from "./store.ts";

test("配置判定は画面上の距離・難易度・形・地図の外を区別する", () => {
  for (const [level, min, large] of [["easy",36,50],["normal",24,36],["hard",14,20]] as const) {
    assert.equal(placement("drag",level,[min,0],10,false,true),"correct");
    assert.equal(placement("drag",level,[min,1],10,true,true),"wrong");
    assert.equal(placement("drag",level,[0,large],200,false,true),"correct");
    assert.equal(placement("drag",level,[1,large],200,true,true),"wrong");
    assert.equal(placement("drag",level,[0,0],10,true,false),"cancel");
    assert.equal(placement("tap",level,[100,100],10,true,true),"correct");
    assert.equal(placement("tap",level,[22,0],10,false,true),"correct");
    assert.equal(placement("tap",level,[22,1],10,false,true),"wrong");
  }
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

test("年・地図・難易度ごとに再開し、完成後は最短の記録を残す", () => {
  const values = new Map<string,string>();
  Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{
    setItem:(k:string,v:string)=>values.set(k,v), getItem:(k:string)=>values.get(k) ?? null, removeItem:(k:string)=>values.delete(k)
  }});
  const map = "pref-06", level = "hard", game = {order:["b","a"],placed:["a"],seconds:62.375,hints:2,mistakes:1};
  assert.deepEqual(settings(),{map:"japan",level:"easy",kana:false,introduced:false});
  configure({map,level,kana:true}); assert.equal(settings().kana,true);
  save(map,level,game); assert.deepEqual(progress(map,level,["a","b"]),game);
  assert.equal(progress(map,"easy"),null); assert.equal(progress(map,level,["a","c"]),null);
  const gameKey = [...values.keys()].find(k => k.includes("game:"))!;
  const empty = {...game,placed:[]};
  save(map,level,empty); assert.equal(values.has(gameKey),false);
  values.set(gameKey,JSON.stringify(empty));
  assert.equal(progress(map,level),null); assert.equal(values.has(gameKey),false);
  assert.ok([...values.keys()].every(k=>k.includes(MAP_YEAR)));
  save(map,level,game);
  assert.ok(finish(map,level,90)); assert.equal(progress(map,level),null);
  assert.ok(!finish(map,level,91)); assert.ok(finish(map,level,62));
  assert.equal(best(map,level),62); assert.equal(cleared(map),3);
  save(map,level,{...game,order:["a","a"]}); assert.equal(progress(map,level),null);
  const key = [...values.keys()].find(k=>k.includes("game:"))!;
  values.set(key,"{"); assert.equal(progress(map,level),null);
  Reflect.deleteProperty(globalThis,"localStorage");
});

test("ストレージへアクセスできないときも遊んで再開できる", () => {
  Object.defineProperty(globalThis,"localStorage",{configurable:true,get(){ throw Error("denied"); }});
  const game = {order:["a","b"],placed:["a"],seconds:9,hints:0,mistakes:0};
  save("japan","normal",game); assert.deepEqual(progress("japan","normal"),game);
  assert.ok(finish("japan","normal",10)); assert.equal(best("japan","normal"),10); assert.equal(progress("japan","normal"),null);
  Reflect.deleteProperty(globalThis,"localStorage");
});

test("全国・8地方・47都道府県のカタログ、地名、中心点、隣接色を点検する", t => {
  const dir = new URL("./maps/"+MAP_YEAR+"/",import.meta.url);
  const json = (file:string) => JSON.parse(readFileSync(new URL(file+".json",dir),"utf8"));
  const catalog = json("catalog");
  const files = readdirSync(dir).filter(f=>f !== "catalog.json" && f.endsWith(".json")).sort();
  assert.equal(files.length,56);
  assert.deepEqual(files,Object.keys(catalog).map(key=>key+".json").sort());
  let pairs = 0, distinct = 0;
  for (const key of Object.keys(catalog)) {
    const map = json(key), geometries = map.objects.pieces.geometries;
    assert.equal(geometries.length,catalog[key],key);
    assert.equal(new Set(geometries.map(g=>g.properties.id)).size,geometries.length,key);
    const decoded = decodeMap(map,key);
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
