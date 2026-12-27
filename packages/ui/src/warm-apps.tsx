import { useEffect } from "react";
import { MENU_BASE, type MainMenu, type MenuApp } from "./main-menu";

const warmed = new Set<string>();

/** The scripts and styles an app's page names, found in its front page (assets are hashed and kept for a year, so the browser keeps them). */
async function assetsOf(base: string): Promise<string[]> {
  const page = await fetch(base, { credentials: "same-origin" });
  if (!page.ok) return [];
  const html = await page.text();
  const found = [...html.matchAll(/(?:src|href)="([^"]*\/assets\/[^"]+)"/g)].map((m) => m[1]!);
  return found.filter((href) => href.startsWith(base) || href.startsWith("/assets/"));
}

/**
 * Fetches, once the page is idle, the scripts of the other apps that this person's menus open, so choosing such a menu finds
 * them already in the browser. Nothing is run and no company data is asked: only the app's public files.
 */
export function warmApps(current: MenuApp, menus: readonly MainMenu[]): void {
  const apps = new Set<MenuApp>();
  for (const m of menus) {
    for (const t of m.tabs) apps.add(t.app);
    apps.add(m.app);
  }
  apps.delete(current);
  for (const app of apps) {
    const base = MENU_BASE[app].replace(/#$/, "");
    if (warmed.has(base)) continue;
    warmed.add(base);
    void assetsOf(base)
      .then((list) => {
        for (const href of list) {
          const link = document.createElement("link");
          link.rel = href.endsWith(".css") ? "prefetch" : "modulepreload";
          if (href.endsWith(".css")) link.as = "style";
          link.href = href;
          document.head.appendChild(link);
        }
      })
      .catch(() => warmed.delete(base));
  }
}

/** Put it beside the row of screens: it draws nothing. */
export function WarmApps({ app, menus }: { app: MenuApp; menus: readonly MainMenu[] }) {
  useEffect(() => {
    const later = (window as { requestIdleCallback?: (f: () => void) => number }).requestIdleCallback;
    const run = () => warmApps(app, menus);
    if (later) later(run);
    else window.setTimeout(run, 2000);
  }, [app, menus]);
  return null;
}
