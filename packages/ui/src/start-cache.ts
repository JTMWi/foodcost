/**
 * What an app learned at its start (who the person is, which parts the business uses), kept for the tab only, so the next app
 * the person opens in this tab can draw at once and check in the background. `sessionStorage` goes with the tab; it is
 * emptied at sign-out and whenever the server says the person is not signed in. Nothing here decides what is allowed:
 * the server still answers every route, and the start asks it again straight away.
 */
const KEY = "fc.start.";

export function cachedStart<T>(app: string): T | null {
  try {
    const text = sessionStorage.getItem(KEY + app);
    return text ? (JSON.parse(text) as T) : null;
  } catch {
    return null;
  }
}

export function rememberStart(app: string, value: unknown): void {
  try {
    sessionStorage.setItem(KEY + app, JSON.stringify(value));
  } catch {
    /* private mode or full: the next start simply waits for the server */
  }
}

/** Forget every app's start: at sign-out, and when the server says nobody is signed in. */
export function forgetStart(): void {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key?.startsWith(KEY)) sessionStorage.removeItem(key);
    }
  } catch {
    /* nothing to forget */
  }
}
