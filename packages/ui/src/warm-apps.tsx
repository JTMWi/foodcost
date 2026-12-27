import { useEffect } from "react";
import type { MainMenu, MenuApp } from "./main-menu";

/**
 * Put it beside the row of screens: it draws nothing. Once the page is idle it fetches the scripts of the other apps the menus open
 * (`warmApps`, loaded only then, so it is not part of any app's first script).
 */
export function WarmApps({ app, menus }: { app: MenuApp; menus: readonly MainMenu[] }) {
  useEffect(() => {
    const later = (window as { requestIdleCallback?: (f: () => void) => number }).requestIdleCallback;
    const run = () => void import("./warm-apps-run").then((m) => m.warmApps(app, menus));
    if (later) later(run);
    else window.setTimeout(run, 2000);
  }, [app, menus]);
  return null;
}
