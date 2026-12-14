import { useEffect, useState } from "react";
import { ask, Unpaired } from "../api.ts";

/**
 * Reads one answer now and every `everyMs`; keeps the last good one when the connection drops. A removed screen reloads to its code.
 * An empty path asks nothing (for an answer only wanted some of the time).
 */
export function useAnswer<T>(path: string, everyMs: number): { data: T | null; offline: boolean; refresh: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [again, setAgain] = useState(0);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if (!path) {
      setData(null);
      return;
    }
    let stop = false;
    const read = async () => {
      try {
        const d = await ask<T>(path);
        if (!stop) {
          setData(d);
          setOffline(false);
        }
      } catch (e) {
        if (e instanceof Unpaired) window.location.reload();
        else if (!stop) setOffline(true);
      }
    };
    void read();
    const id = setInterval(() => void read(), everyMs);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [path, everyMs, again]);
  return { data, offline, refresh: () => setAgain((n) => n + 1) };
}

/** The time of day on a screen, to the minute. */
export function useClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

export const hhmm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
