import { useCallback, useEffect, useRef, useState } from "react";
import { secureConnection } from "@foodcost/ui";

const DAY_MS = 24 * 60 * 60 * 1000;
const keyOf = (recipeId: string) => `fc.ticks.${recipeId}`;

/** What was ticked on a recipe, kept on this phone only. A tick that is more than a day old is forgotten. */
function read(recipeId: string, now: number): Record<string, number> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(keyOf(recipeId)) ?? "{}");
    if (!raw || typeof raw !== "object") return {};
    const kept: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw)) if (typeof v === "number" && now - v < DAY_MS) kept[k] = v;
    return kept;
  } catch {
    return {};
  }
}

/** Ticks for the lines and steps of one recipe: `has(id)`, `flip(id)`, `clear()`. Ids are the line or step ids. */
export function useTicks(recipeId: string) {
  const [ticks, setTicks] = useState<Record<string, number>>(() => read(recipeId, Date.now()));
  useEffect(() => setTicks(read(recipeId, Date.now())), [recipeId]);
  const save = (next: Record<string, number>) => {
    setTicks(next);
    try {
      if (Object.keys(next).length) localStorage.setItem(keyOf(recipeId), JSON.stringify(next));
      else localStorage.removeItem(keyOf(recipeId));
    } catch {
      // Storage may be full or refused: the ticks then last until the page is closed.
    }
  };
  return {
    has: (id: string) => id in ticks,
    count: Object.keys(ticks).length,
    flip: (id: string) => {
      const next = { ...ticks };
      if (id in next) delete next[id];
      else next[id] = Date.now();
      save(next);
    },
    clear: () => save({}),
  };
}

type WakeLockSentinelLike = { release: () => Promise<void> };
type WakeLockApi = { request: (type: "screen") => Promise<WakeLockSentinelLike> };
const wakeLockApi = (): WakeLockApi | null => {
  const w = (typeof navigator === "undefined" ? undefined : (navigator as unknown as { wakeLock?: WakeLockApi }).wakeLock) ?? null;
  return w;
};

/** Whether a browser can keep the screen on here: it needs the Screen Wake Lock and a secure connection. */
export function wakeLockState(): "yes" | "plain" | "no" {
  if (!wakeLockApi()) return "no";
  return secureConnection() ? "yes" : "plain";
}

/** Keeps the screen on while `on`; asks again when the page comes back, because the browser drops the lock then. */
export function useScreenOn(on: boolean) {
  const lock = useRef<WakeLockSentinelLike | null>(null);
  const ask = useCallback(async () => {
    const api = wakeLockApi();
    if (!api || lock.current) return;
    try {
      lock.current = await api.request("screen");
    } catch {
      lock.current = null;
    }
  }, []);
  useEffect(() => {
    if (!on || wakeLockState() !== "yes") return;
    void ask();
    const back = () => {
      if (document.visibilityState === "visible") {
        lock.current = null;
        void ask();
      }
    };
    document.addEventListener("visibilitychange", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      const held = lock.current;
      lock.current = null;
      void held?.release().catch(() => {});
    };
  }, [on, ask]);
}

/** The switch's state, kept for next time on this phone. */
export function useCookingMode() {
  const [on, setOn] = useState(false);
  useScreenOn(on);
  return { on, set: setOn };
}
