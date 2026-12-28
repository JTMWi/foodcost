import { useCallback, useEffect, useRef, useState } from "react";
import { secureConnection, textsOf } from "@foodcost/ui";
import en from "./locales/en/cooking.json";

const t = textsOf("web", en);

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

/** The switch itself. Its own file, fetched only when a recipe is opened, so the app's first script stays small. */
export function KeepScreenOn() {
  const cooking = useCookingMode();
  const state = wakeLockState();
  if (state === "no") return null;
  if (state === "plain") return <span className="fc-line__sub">{t("cooking.keepScreenOnNeedsSecure")}</span>;
  return (
    <button type="button" className="fc-chip" aria-pressed={cooking.on} onClick={() => cooking.set(!cooking.on)}>
      {cooking.on ? t("cooking.screenStaysOn") : t("cooking.keepScreenOn")}
    </button>
  );
}
