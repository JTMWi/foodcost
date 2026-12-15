import { useEffect, useRef, useSyncExternalStore } from "react";
import { t } from "./texts";

/*
 * Pop-up messages at the bottom of the screen, for what happened while the person looked elsewhere on a long page.
 * They come on top of the inline notices, never instead of them. A message fades out by itself: when its time is up,
 * or as soon as the person taps or clicks anywhere else on the screen. Only work in progress stays until it is done. One shared list, so any screen (or a plain function
 * such as a save handler) can add one; `Screen` shows them.
 */

export type ToastTone = "info" | "error";

export interface ToastItem {
  id: number;
  tone: ToastTone;
  text: string;
  /** Read out by screen readers. Off when the same words are already an inline notice that announces itself. */
  announce: boolean;
  /** Stays until `dismissToast` (work in progress), instead of going after a while. */
  sticky: boolean;
  /** Fading out: gone after `TOAST_FADE_MS`. */
  leaving?: boolean;
}

/** How long a message stays: errors stay longer, because they say something went wrong and what to do. */
export const TOAST_MS: Record<ToastTone, number> = { info: 5000, error: 12000 };
/** How long the fade out takes (the same time as in the stylesheet). */
export const TOAST_FADE_MS = 200;
const MAX_SHOWN = 3;

let items: ToastItem[] = [];
let next = 1;
const listeners = new Set<() => void>();
const publish = (list: ToastItem[]) => {
  items = list;
  for (const l of listeners) l();
};

/** Adds a message. The same words still showing are not added twice. Returns its id. */
export function showToast(text: string, tone: ToastTone = "info", options: { announce?: boolean; sticky?: boolean } = {}): number {
  const same = items.find((i) => i.text === text && i.tone === tone);
  if (same) return same.id;
  const id = next++;
  publish([...items, { id, tone, text, announce: options.announce ?? true, sticky: options.sticky ?? false }].slice(-MAX_SHOWN));
  return id;
}

export function dismissToast(id: number): void {
  publish(items.filter((i) => i.id !== id));
}

/** Fades a message out, then removes it. */
export function fadeToast(id: number): void {
  const item = items.find((i) => i.id === id);
  if (!item || item.leaving) return;
  publish(items.map((i) => (i.id === id ? { ...i, leaving: true } : i)));
  setTimeout(() => dismissToast(id), TOAST_FADE_MS);
}

/** A tap or click outside the messages: every message but work in progress fades out. */
function tappedElsewhere(e: Event) {
  if (e.target instanceof Element && e.target.closest(".fc-toasts")) return;
  for (const i of items) if (!i.sticky) fadeToast(i.id);
}

/** For tests: removes everything. */
export function clearToasts(): void {
  publish([]);
}

/** `const toast = useToast(); toast.error("…")`. */
export function useToast() {
  return TOAST;
}
const TOAST = {
  show: (text: string) => showToast(text, "info"),
  /** Work in progress ("Saving 5 recipes…"): stays until it is dismissed with the returned id. */
  working: (text: string) => showToast(text, "info", { sticky: true }),
  error: (text: string) => showToast(text, "error"),
  dismiss: dismissToast,
};

function subscribe(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

/** Shown once per screen (`Screen` does it). */
export function Toaster() {
  const list = useSyncExternalStore(subscribe, () => items);
  useEffect(() => {
    document.addEventListener("pointerdown", tappedElsewhere);
    return () => document.removeEventListener("pointerdown", tappedElsewhere);
  }, []);
  if (!list.length) return null;
  return (
    <div className="fc-toasts">
      {list.map((i) => (
        <Toast key={i.id} item={i} />
      ))}
    </div>
  );
}

function Toast({ item }: { item: ToastItem }) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const start = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => fadeToast(item.id), TOAST_MS[item.tone]);
  };
  const hold = () => clearTimeout(timer.current);
  useEffect(() => {
    if (!item.sticky) start();
    return hold;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the timer starts once, when the message appears
  }, []);
  const role = item.announce ? (item.tone === "error" ? "alert" : "status") : undefined;
  return (
    <div
      className={["fc-toast", item.tone === "error" ? "fc-toast--error" : "", item.leaving ? "fc-toast--leaving" : ""]
        .filter(Boolean)
        .join(" ")}
      role={role}
      // The time runs on while the pointer rests on a message (it would otherwise cover what is under it for good);
      // it waits only while the keyboard is on the message's own button.
      onFocus={hold}
      onBlur={item.sticky ? undefined : start}
    >
      <span className="fc-toast__text">{item.text}</span>
      <button type="button" className="fc-toast__close" onClick={() => dismissToast(item.id)} aria-label={t("toast.dismiss")}>
        ×
      </button>
    </div>
  );
}
