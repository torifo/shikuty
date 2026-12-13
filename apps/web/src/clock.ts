import { formatTime } from "./rules.ts";

export function clock(host: HTMLElement, initial: number, signal: AbortSignal) {
  let elapsed = initial * 1000, start: number | null = null, timer = 0, last = "";
  host.setAttribute("role", "timer");
  const seconds = () => (elapsed + (start === null ? 0 : performance.now()-start))/1000;
  function render() {
    const n = Math.floor(seconds()), time = formatTime(n);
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
      host.setAttribute("aria-label", `経過時間 ${Math.floor(n/60)}分${n%60}秒`);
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
  return { seconds, stop };
}
