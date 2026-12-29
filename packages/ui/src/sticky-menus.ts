/**
 * The menus stay in view while a page scrolls: the black band with the title, the tab menu, the page's action menu and the submenu
 * stand one under the other at the top. Each is `position: sticky` in the style sheet; this file only does what a style sheet cannot:
 * it measures the rows so each one knows how far down to stick (`--fc-stick-*`), and it says when the page has scrolled
 * (`data-fc-compact` on the page's root), so the rows shrink. Properties are set through the CSSOM, which the CSP allows.
 */
const ROWS = [
  { selector: ".fc-header", name: "--fc-stick-band" },
  { selector: ".fc-tab-menu", name: "--fc-stick-tab-menu" },
  { selector: ".fc-header__action-menu", name: "--fc-stick-action-menu" },
  { selector: ".fc-view-menu", name: "--fc-stick-view-menu" },
] as const;

/** The sidebar as a bottom bar (a phone, or a look that keeps it there at a desk): its height, so a page's action menu at the bottom stands above it. */
const BOTTOM_BAR = "--fc-bottom-bar";

/** Compact after this many pixels of scrolling, and loose again only back near the top, so the shrinking itself cannot flicker. */
export const COMPACT_ON = 80;
export const COMPACT_OFF = 20;

/** Whether the rows are compact, given where the page is and how it was. */
export function compactAt(scrollY: number, was: boolean): boolean {
  if (was) return scrollY > COMPACT_OFF;
  return scrollY > COMPACT_ON;
}

let users = 0;
let stop: (() => void) | null = null;

function install(): () => void {
  const root = document.documentElement;
  let frame = 0;
  let compact = false;
  const seen = new Set<Element>();
  const watcher = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => later());

  const measure = () => {
    frame = 0;
    let top = 0;
    const now = new Set<Element>();
    for (const row of ROWS) {
      root.style.setProperty(row.name, `${top}px`);
      const el = document.querySelector<HTMLElement>(row.selector);
      if (!el) continue;
      now.add(el);
      // A look may put the action menu at the bottom of the page: it then takes no room at the top.
      if (getComputedStyle(el).top !== "auto") top += el.getBoundingClientRect().height;
    }
    const bar = document.querySelector<HTMLElement>(".fc-sidebar");
    const atBottom = bar && getComputedStyle(bar).position === "sticky";
    root.style.setProperty(BOTTOM_BAR, `${atBottom ? bar.getBoundingClientRect().height : 0}px`);
    if (bar) now.add(bar);
    for (const el of now) if (!seen.has(el)) watcher?.observe(el);
    for (const el of seen) if (!now.has(el)) watcher?.unobserve(el);
    seen.clear();
    for (const el of now) seen.add(el);
  };
  function later() {
    if (!frame) frame = requestAnimationFrame(measure);
  }
  const scrolled = () => {
    const next = compactAt(window.scrollY, compact);
    if (next === compact) return;
    compact = next;
    if (compact) root.setAttribute("data-fc-compact", "1");
    else root.removeAttribute("data-fc-compact");
    later();
  };

  const changes = new MutationObserver(later);
  changes.observe(document.body, { childList: true, subtree: true });
  window.addEventListener("scroll", scrolled, { passive: true });
  window.addEventListener("resize", later);
  measure();
  scrolled();
  return () => {
    changes.disconnect();
    watcher?.disconnect();
    window.removeEventListener("scroll", scrolled);
    window.removeEventListener("resize", later);
    if (frame) cancelAnimationFrame(frame);
    root.removeAttribute("data-fc-compact");
    for (const row of ROWS) root.style.removeProperty(row.name);
    root.style.removeProperty(BOTTOM_BAR);
  };
}

/** Called by `Screen` (fetched on first use, so it stays out of the first script): one set of listeners however many screens are drawn. */
export function watchMenus(): () => void {
  if (users++ === 0) stop = install();
  return () => {
    if (--users === 0) {
      stop?.();
      stop = null;
    }
  };
}
