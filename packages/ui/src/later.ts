import { lazy, type ComponentType } from "react";

const loaders: Array<() => Promise<unknown>> = [];

/**
 * A screen fetched when first opened, so an app's first script stays small. Every one is also remembered, so `preloadScreens`
 * can fetch the rest while the page is idle and a tap finds the script already in the browser.
 */
export function later<P extends object>(load: () => Promise<ComponentType<P>>) {
  loaders.push(load);
  return lazy(async () => ({ default: await load() }));
}

type Idle = (run: () => void) => unknown;

/**
 * Call once after the app is drawn. Fetches the screens that `later` knows, one at a time and only while the browser is idle,
 * on every kind of connection (John, 29 Dec). A failed fetch is left for the tap to try again. Nothing is run: only the scripts.
 */
export function preloadScreens(): void {
  const idle: Idle = (globalThis as { requestIdleCallback?: Idle }).requestIdleCallback ?? ((run) => setTimeout(run, 200));
  let next = 0;
  const step = () => {
    const load = loaders[next++];
    if (!load) return;
    void load().then(
      () => idle(step),
      () => idle(step),
    );
  };
  idle(step);
}
