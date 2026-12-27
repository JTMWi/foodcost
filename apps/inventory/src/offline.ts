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
  /** Who made it: a phone shared by two people sends each person's counts under their own sign-in. Older counts have none. */
  userId?: string | null;
  itemId: string;
  locationId: string;
  packs: number | null;
  qty: number;
  /** An open pack counted by eye: the share of one pack that is left (0 to 1). Sent instead of loose units. */
  open?: number | null;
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
let person: string | null = null;
export function setCompany(id: string, userId: string | null = null) {
  company = id;
  person = userId;
}
/** Is this count the signed-in person's to send? */
const mineToSend = (c: PendingCount) => c.companyId === company && (!c.userId || !person || c.userId === person);

/** Keeps a count on the phone and tries to send it straight away. */
export function addCount(c: Omit<PendingCount, "eventId" | "companyId" | "userId" | "at">): PendingCount {
  if (!company) throw new Error(t("offline.noCompanyChosen"));
  const count: PendingCount = { ...c, eventId: newId(), companyId: company, userId: person, at: Date.now() };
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
  const mine = state.queue.filter(mineToSend);
  if (!mine.length) return;
  set({ sending: true });
  let batch: PendingCount[] = [];
  try {
    for (let i = 0; i < mine.length; i += 200) {
      batch = mine.slice(i, i + 200);
      const { results } = await api<{ results: { eventId: string; ok: boolean; error?: string }[] }>("/kitchen/stock/counts", {
        method: "POST",
        body: {
          counts: batch.map(({ eventId, itemId, locationId, packs, qty, open, at, stocktakeId }) => ({
            eventId,
            itemId,
            locationId,
            packs,
            qty,
            ...(open != null ? { open } : {}),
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
    // The server read it and said no (too big, not allowed, wrong shape): sending the same thing again will never work, so say so.
    else if (e instanceof ApiError && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status)) {
      const gone = new Set(batch.map((c) => c.eventId));
      set({
        queue: state.queue.filter((c) => !gone.has(c.eventId)),
        problems: [...state.problems, ...batch.map((count) => ({ count, error: e.message }))],
      });
    }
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
