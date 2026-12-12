/*
 * After a save fails on a long form, the field that is wrong may be far off screen while the person stays at
 * the Save button. Once a form has been submitted (or a button pressed), the first field that becomes invalid
 * within the next few seconds is scrolled into view and given focus.
 */

const WINDOW_MS = 8000;

/** Starts watching the page; returns a function that stops. Call once per app, at its root. */
export function focusFirstInvalid(doc: Document = document): () => void {
  let until = 0;
  const arm = () => {
    until = Date.now() + WINDOW_MS;
  };
  const onClick = (e: Event) => {
    if ((e.target as Element | null)?.closest?.("button, [type=submit]")) arm();
  };
  const check = () => {
    if (Date.now() > until) return;
    const first = doc.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (!first) return;
    until = 0;
    const calm = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    first.scrollIntoView?.({ block: "center", behavior: calm ? "auto" : "smooth" });
    first.focus({ preventScroll: true });
  };
  const observer = new MutationObserver(check);
  observer.observe(doc.body, { subtree: true, attributes: true, attributeFilter: ["aria-invalid"], childList: true });
  doc.addEventListener("submit", arm, true);
  doc.addEventListener("click", onClick, true);
  return () => {
    observer.disconnect();
    doc.removeEventListener("submit", arm, true);
    doc.removeEventListener("click", onClick, true);
  };
}
