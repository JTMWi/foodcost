import { useSyncExternalStore } from "react";
import { newId, textsOf } from "@foodcost/ui";
import { api, ApiError } from "./api.ts";
import en from "./locales/en/offline.json";

const t = textsOf("inventory", en);

/**
 * What the app keeps on the phone so counting works without signal:
 * the last stock list, the running stocktake and the barcodes (to find items
 * offline), and the counts not sent yet. Each count gets its own id when it
 * is made, so sending it twice records it once; it keeps the time it was
 * made, so the server applies it at that moment.
 */
export interface PendingCount {
  eventId: string;
  companyId: string;
  itemId: string;
  locationId: string;
  packs: number | null;
  qty: number;
  at: number;
  stocktakeId: string | null;
  /** For messages: "Oat milk in Cooler". */
  label: string;
}
export interface Problem {
  count: PendingCount;
  error: string;
}

const KEY = "foodcost.inventory";
const read = <T>(k: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(`${KEY}.${k}`);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
};
const write = (k: string, v: unknown) => {
  try {
    localStorage.setItem(`${KEY}.${k}`, JSON.stringify(v));
  } catch {
    /* storage full or private mode */
  }
};

interface State {
  queue: PendingCount[];
  problems: Problem[];
  online: boolean;
  sending: boolean;
  lastSent: number | null;
}
let state: State = {
  queue: read<PendingCount[]>("queue", []),
  problems: read<Problem[]>("problems", []),
  online: typeof navigator === "undefined" ? true : navigator.onLine,
  sending: false,
  lastSent: null,
};
const listeners = new Set<() => void>();
function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  if ("queue" in patch) write("queue", state.queue);
  if ("problems" in patch) write("problems", state.problems);
  for (const l of listeners) l();
}
export const useOffline = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );

/** Last answers from the server, per company, to show while offline. */
export const cached = <T>(companyId: string, name: string): T | null => read<T | null>(`${companyId}.${name}`, null);
export const keep = (companyId: string, name: string, value: unknown) => write(`${companyId}.${name}`, value);

let company: string | null = null;
export function setCompany(id: string) {
  company = id;
}

/** Keeps a count on the phone and tries to send it straight away. */
export function addCount(c: Omit<PendingCount, "eventId" | "companyId" | "at">): PendingCount {
  if (!company) throw new Error(t("offline.noCompanyChosen"));
  const count: PendingCount = { ...c, eventId: newId(), companyId: company, at: Date.now() };
  set({ queue: [...state.queue, count] });
  void send();
  return count;
}

export function dismissProblem(eventId: string) {
  set({ problems: state.problems.filter((p) => p.count.eventId !== eventId) });
}

/** Sends the waiting counts of the current company. Safe to call often. */
export async function send(): Promise<void> {
  if (state.sending || !company) return;
  const mine = state.queue.filter((c) => c.companyId === company);
  if (!mine.length) return;
  set({ sending: true });
  try {
    for (let i = 0; i < mine.length; i += 200) {
      const batch = mine.slice(i, i + 200);
      const { results } = await api<{ results: { eventId: string; ok: boolean; error?: string }[] }>("/kitchen/stock/counts", {
        method: "POST",
        body: {
          counts: batch.map(({ eventId, itemId, locationId, packs, qty, at, stocktakeId }) => ({
            eventId,
            itemId,
            locationId,
            packs,
            qty,
            at,
            stocktakeId,
          })),
        },
      });
      const failed = new Map(results.filter((r) => !r.ok).map((r) => [r.eventId, r.error ?? t("offline.itCouldnTBeSaved")]));
      const done = new Set(batch.map((c) => c.eventId));
      set({
        queue: state.queue.filter((c) => !done.has(c.eventId)),
        problems: [
          ...state.problems,
          ...batch.filter((c) => failed.has(c.eventId)).map((count) => ({ count, error: failed.get(count.eventId)! })),
        ],
        online: true,
        lastSent: Date.now(),
      });
    }
  } catch (e) {
    // No signal (or signed out): keep everything and try again later.
    if (e instanceof ApiError && e.status === 0) set({ online: false });
  } finally {
    set({ sending: false });
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    set({ online: true });
    void send();
  });
  window.addEventListener("offline", () => set({ online: false }));
  // Phones don't always tell when the signal comes back: try again every 20 seconds while counts wait.
  setInterval(() => {
    if (state.queue.length) void send();
  }, 20_000);
}
