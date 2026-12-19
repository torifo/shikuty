import { formatTime } from "./rules.ts";

// limit（秒）があれば残り時間を数え、0 になったら 1 回だけ up を呼ぶ。free(at) で at 秒からの経過時間に戻す
export function clock(host: HTMLElement, initial: number, signal: AbortSignal, limit = 0, up = () => {}) {
  let elapsed = initial * 1000, start: number | null = null, timer = 0, last = "", fired = false;
  host.setAttribute("role", "timer");
  const seconds = () => (elapsed + (start === null ? 0 : performance.now()-start))/1000;
  function render() {
    const n = Math.floor(seconds()), shown = limit ? Math.max(0, limit - n) : n, time = formatTime(shown);
    host.classList.toggle("limit", limit > 0);
    if (limit && n >= limit && !fired) { fired = true; setTimeout(up); } // 呼ぶ側の準備が済んでから
    if (time !== last) {
      if (time.length !== last.length) host.replaceChildren();
      [...time].forEach((char, i) => {
        let slot = host.children[i] as HTMLElement | undefined;
        if (!slot) {
          slot = document.createElement("span"); slot.className = char === ":" ? "separator" : "digit";
          slot.setAttribute("aria-hidden","true"); host.append(slot);
        }
        if (slot.dataset.char === char) return;
        const track = document.createElement("span"); track.className = "digit-track";
        for (const c of [slot.dataset.char, char]) if (c !== undefined) {
          const cell = document.createElement("span"); cell.textContent = c; track.append(cell);
        }
        if (track.children.length === 2) track.classList.add("roll");
        slot.dataset.char = char; slot.replaceChildren(track);
      });
      host.setAttribute("aria-label", `${limit ? "残り" : "経過"}時間 ${Math.floor(shown/60)}分${shown%60}秒`);
      last = time;
    }
  }
  function pause() {
    if (start !== null) elapsed += performance.now()-start;
    start = null; clearInterval(timer); render();
  }
  function visibility() {
    pause();
    if (!document.hidden) { start = performance.now(); timer = window.setInterval(render, 200); }
  }
  function stop() { pause(); document.removeEventListener("visibilitychange", visibility); }
  document.addEventListener("visibilitychange", visibility, {signal});
  signal.addEventListener("abort", stop, {once:true});
  visibility();
  return { seconds, stop, free(at: number) { limit = 0; elapsed = at*1000; if (start !== null) start = performance.now(); last = ""; render(); } };
}
