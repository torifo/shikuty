import { icon } from "./icons.ts";
import { invite, invited, played } from "./store.ts";

interface InstallEvent extends Event { prompt(): Promise<void> }
// Android と PC の Chrome・Edge は、追加できる状態になるとこの出来事が届く。受け取っておき、案内のボタンを押したときに端末の確認を出す
let ready: InstallEvent | null = null, offer = () => {};
window.addEventListener("beforeinstallprompt",e => {
  e.preventDefault(); ready = e as InstallEvent; offer();
});
// iPhone・iPad には追加を呼び出す仕組みが無いので、手順を見せる。アプリの中のブラウザ（LINE など）からは追加できない
const apple = () => (/iPhone|iPad|iPod/.test(navigator.userAgent) || /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  && /Safari\//.test(navigator.userAgent) && !/\b(Line|FBAN|FBAV|Instagram)\b/.test(navigator.userAgent);
const installed = () => matchMedia("(display-mode:standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

// 1 度遊んでホームに戻った人に、1 回だけ出す。新しい版への読み直しで消えないよう、少し待つ
export function offerInstall(home: HTMLElement, signal: AbortSignal) {
  let waited = false;
  offer = () => {
    if (!waited || signal.aborted || !ready && !apple() || installed() || invited() || !played()) return;
    invite();
    const title = `シクティを${matchMedia("(pointer:coarse)").matches ? "ホーム画面" : "アプリ"}に`;
    home.insertAdjacentHTML("beforeend",`<aside class="install" aria-label="${title}追加"><img src="/icon-192.png" alt=""><p><strong>${title}</strong>${ready
      ? `<small>次からアイコンで開けます</small>` : `<small>共有${icon("share")} →「ホーム画面に追加」</small><small>共有が無いときは「…」の中</small><small>今の記録は引き継がれません</small>`}</p>
      ${ready ? '<button class="add">追加する</button>' : ""}<button class="dismiss" aria-label="案内を閉じる">${icon("close")}</button></aside>`);
    const card = home.querySelector(".install")!;
    card.addEventListener("click",e => {
      const button = (e.target as Element).closest("button");
      if (!button) return;
      if (button.matches(".add")) void ready?.prompt();
      ready = null; card.remove();
    },{signal});
  };
  const timer = window.setTimeout(() => { waited = true; offer(); },1200);
  signal.addEventListener("abort",() => clearTimeout(timer),{once:true});
}
