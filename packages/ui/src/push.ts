import { secureConnection } from "./ids";

/*
 * Web push in the browser (ADR 0033): what this browser can do, switching a subscription on and off, and forgetting
 * it at sign-out. No words here: each app says them in its own texts. Nothing asks for permission by itself;
 * `switchPushOn` is only ever called from a tap.
 */

/**
 * "plain": no https, so browsers offer no push. "install": an iPhone or iPad showing the app in a browser tab, where
 * push only works once the app is on the Home Screen. "none": this browser has no push. "blocked": the person (or
 * the phone's settings) said no to notifications for this address. "ready": it can be switched on.
 */
export type PushSupport = "plain" | "install" | "none" | "blocked" | "ready";

const appleTouch = (n: Navigator) => /iPad|iPhone|iPod/.test(n.userAgent) || (n.platform === "MacIntel" && (n.maxTouchPoints ?? 0) > 1);
const onHomeScreen = (w: Window) =>
  (w.navigator as Navigator & { standalone?: boolean }).standalone === true ||
  (typeof w.matchMedia === "function" && w.matchMedia("(display-mode: standalone)").matches);

export function pushSupport(w: Window = window): PushSupport {
  if (!secureConnection()) return "plain";
  if (appleTouch(w.navigator) && !onHomeScreen(w)) return "install";
  if (!("serviceWorker" in w.navigator) || !("PushManager" in w) || !("Notification" in w)) return "none";
  return (w as Window & typeof globalThis).Notification.permission === "denied" ? "blocked" : "ready";
}

/** The browser and the system as people name them, for the list of phones; null for what can't be told. */
export function deviceNames(n: Navigator = navigator): { browser: string | null; system: string | null } {
  const ua = n.userAgent;
  const system = appleTouch(n)
    ? /iPad/.test(ua) || n.platform === "MacIntel"
      ? "iPad"
      : "iPhone"
    : /Android/.test(ua)
      ? "Android"
      : /Windows/.test(ua)
        ? "Windows"
        : /Mac OS X/.test(ua)
          ? "Mac"
          : /Linux/.test(ua)
            ? "Linux"
            : null;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\/|FxiOS/.test(ua)
      ? "Firefox"
      : /SamsungBrowser/.test(ua)
        ? "Samsung Internet"
        : /Chrome\/|CriOS/.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : null;
  return { browser, system };
}

export interface PushKeys {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}
const keysOf = (sub: PushSubscription): PushKeys | null => {
  const json = sub.toJSON();
  return json.endpoint && json.keys?.p256dh && json.keys.auth
    ? { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } }
    : null;
};
const bytesOf = (base64url: string) => {
  const text = atob(base64url.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
};
/** The service worker of the app this page belongs to; null when there is none (a dev server, an old browser). */
async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  return (await navigator.serviceWorker.getRegistration()) ?? null;
}

/** The address this browser holds now, or null when notifications are not switched on here. */
export async function pushEndpoint(): Promise<string | null> {
  try {
    return (await (await registration())?.pushManager.getSubscription())?.endpoint ?? null;
  } catch {
    return null;
  }
}

/**
 * Asks for permission (the browser's own question) and subscribes with the server's public key. Call from a tap.
 * "blocked": the person said no. "failed": the browser could not subscribe (no service worker yet, no connection to
 * its push service). A subscription made for another key is replaced.
 */
export async function switchPushOn(publicKey: string): Promise<PushKeys | "blocked" | "failed"> {
  try {
    if ((await Notification.requestPermission()) !== "granted") return "blocked";
    const reg = await registration();
    if (!reg) return "failed";
    const subscribe = () => reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytesOf(publicKey) });
    let sub: PushSubscription;
    try {
      sub = await subscribe();
    } catch {
      // Subscribed under an older key (the server's key pair was replaced): drop that one and try once more.
      await (await reg.pushManager.getSubscription())?.unsubscribe();
      sub = await subscribe();
    }
    return keysOf(sub) ?? "failed";
  } catch {
    return "failed";
  }
}

/** Ends this browser's subscription; the address it had is returned so the server can forget it too. */
export async function switchPushOff(): Promise<string | null> {
  try {
    const sub = await (await registration())?.pushManager.getSubscription();
    if (!sub) return null;
    const { endpoint } = sub;
    await sub.unsubscribe();
    return endpoint;
  } catch {
    return null;
  }
}

/**
 * Signing out on this phone: every app's subscription here ends, and `forget` tells the server each address while
 * the sign-in still holds. Never throws: signing out goes on whatever happens here.
 */
export async function forgetPushHere(forget: (endpoint: string) => Promise<unknown>): Promise<void> {
  try {
    if (!secureConnection() || !("serviceWorker" in navigator)) return;
    for (const reg of await navigator.serviceWorker.getRegistrations()) {
      const sub = await reg.pushManager?.getSubscription();
      if (!sub) continue;
      await forget(sub.endpoint).catch(() => {});
      await sub.unsubscribe();
    }
  } catch {
    /* nothing to forget */
  }
}
