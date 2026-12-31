import { isCity, latestYear, mapTitle, type MapData } from "./maps.ts";
import { icon } from "./icons.ts";
import { shareText, spellTime, type Level } from "./rules.ts";

// 送る絵（1200×675）。左に数と時間、右に組み上がった地図
async function picture(data: MapData, seconds: number) {
  const W = 1200, H = 675, box = 590, left = 60, canvas = document.createElement("canvas"), g = canvas.getContext("2d")!;
  canvas.width = W; canvas.height = H;
  const css = getComputedStyle(document.documentElement), color = (name: string) => css.getPropertyValue("--"+name).trim();
  const city = isCity(data.id), old = data.year === latestYear() ? "" : data.year+"年の", count = String(data.pieces.length);
  const text = (value: string, y: number, size: number, tone: string, font = "body", x = left) => {
    const set = (px: number) => { g.font = `700 ${px}px ${color(font)}`; return g.measureText(value).width; };
    const room = W-box-60-x, width = set(size);
    if (width > room) set(size*room/width);
    g.fillStyle = color(tone); g.fillText(value,x,y);
    return x+g.measureText(value).width;
  };
  await Promise.all(["head","body"].map(font => document.fonts.load(`700 48px ${color(font)}`,"いまの市町村ピース"+mapTitle(data.id))));
  g.fillStyle = color("paper"); g.fillRect(0,0,W,H);
  const [x,y,w,h] = data.frame, s = Math.min(box/w,(H-90)/h);
  g.save(); g.beginPath(); g.rect(W-60-box,0,box+60,H); g.clip(); // 遠い離島が文字に重ならないように
  g.translate(W-40-box/2-(x+w/2)*s,H/2-(y+h/2)*s); g.scale(s,s);
  g.lineJoin = "round"; g.lineWidth = 1.4/s; g.strokeStyle = color("edge");
  for (const p of data.pieces) {
    const path = new Path2D(p.d);
    g.fillStyle = color("c"+p.c); g.fill(path,"evenodd"); g.stroke(path);
  }
  g.restore();
  text("シクティ　日本地図のパズル",92,26,"main");
  if (city) { text(`いまの${mapTitle(data.id)}は`,190,52,"ink","head"); text(`${data.year}年に`,262,52,"ink","head"); }
  else text(old+(data.id === "japan" ? "日本地図" : mapTitle(data.id)),226,60,"ink","head");
  text(city ? "の市町村" : "ピース",420,44,"ink","head",text(count,420,150,"accent")+10);
  text(`${spellTime(seconds)}で組みました`,496,34,"sub");
  text("shikuty.opus.riumu.net",590,26,"main");
  text("地図：国土数値情報（国土交通省）を加工",626,16,"sub");
  const blob = await new Promise<Blob | null>(ok => canvas.toBlob(ok,"image/png"));
  return blob && new File([blob],"shikuty.png",{type:"image/png"});
}

// 結果を送るボタン。スマホは絵を付けて共有の画面を、PC は文とリンクを入れた X の投稿画面を開く
export function shareButton(data: MapData, level: Level, seconds: number, signal: AbortSignal) {
  const phone = !!navigator.share && matchMedia("(pointer:coarse)").matches;
  const text = shareText({ city:isCity(data.id), name:data.id === "japan" ? "日本地図" : mapTitle(data.id), year:data.year === latestYear() ? "" : data.year, count:data.pieces.length, seconds });
  const url = `${location.origin}/#/play/${data.year}/${data.id}/${level}`;
  const button = document.createElement("button");
  button.className = "share"; button.innerHTML = icon("share")+(phone ? "結果を送る" : "X（Twitter）に送る");
  let files: File[] = [];
  // 押してから作ると、ブラウザが共有の画面を開かせてくれないことがある。絵が作れなくても文は送れる
  if (phone) picture(data,seconds).then(file => { if (file && navigator.canShare?.({files:[file]})) files = [file]; }).catch(()=>{});
  button.addEventListener("click",()=> {
    if (phone) navigator.share({ text:text+"\n"+url, ...(files.length && {files}) }).catch(()=>{ /* 送るのをやめたとき */ });
    else window.open("https://x.com/intent/post?"+new URLSearchParams({text,url}),"_blank","noopener");
  },{signal});
  return button;
}
