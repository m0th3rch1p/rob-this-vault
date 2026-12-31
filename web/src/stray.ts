/**
 * The second click of a double click lands where the first one did. If the page has put something else there meanwhile,
 * nobody meant to press that: a digit of a PIN pad that has just opened, or a link to another page.
 */
const QUICK_MS = 350;

export function ignoreStrayClicks(): void {
  let last: { on: Element; text: string | null; at: number } | null = null;
  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const on = event.target.closest("a, button, summary, label, input") ?? event.target;
    const quick = event.detail > 1 || ((event as PointerEvent).pointerType === "touch" && event.timeStamp - (last?.at ?? 0) < QUICK_MS);
    // Two quick taps on two keys that were both there before are two taps.
    if (quick && last && (!last.on.isConnected || last.on.textContent !== last.text)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    last = { on, text: on.textContent, at: event.timeStamp };
  }, true);
}
