import { secureConnection } from "@foodcost/ui";

/*
 * A clock kiosk with no connection (ADR 0029, phase 3). On https only: the browser's own crypto checks a PIN and keeps the saved list
 * unreadable to the page, and a service worker loads the page itself. The tablet keeps, for each person, a salt and a check value (a hash of
 * what the PIN derives), never a PIN and never the key that signs. A typed PIN is turned into that key here, compared by its hash,
 * and used to sign each queued punch, so the server can tell a punch made with the right PIN from one that was edited or invented.
 */
export const QUEUE_MAX = 200;
export const QUEUE_MAX_AGE_MS = 72 * 3_600_000;
export const LOCK_TRIES = 5;
export const LOCK_MS = 10 * 60_000;

export interface Entry {
  id: string;
  salt: string;
  check: string;
  iterations: number;
}
export interface Person {
  id: string;
  name: string;
}
export type Action = "in" | "break_start" | "break_end" | "out";
export type Doing = "out" | "in" | "break";
export interface Punch {
  eventId: string;
  staffId: string;
  name: string;
  action: Action;
  at: number;
  sig: string;
}
export interface Problem {
  eventId: string;
  name: string;
  action: Action;
  at: number;
  message: string;
}
export interface Saved {
  people: Person[];
  entries: Entry[];
  /** After this the saved list is no longer trusted: 48 hours after the last contact. */
  validUntil: number;
  fetchedAt: number;
  /** What each person was doing at the last contact; queued punches are laid over it. */
  status: Record<string, Doing>;
  queue: Punch[];
  problems: Problem[];
  locks: Record<string, { fails: number; until: number }>;
}

/** Where the saved state lives: the browser's database in use, a plain map in tests. */
export interface Backend {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
}

export function idbBackend(): Backend {
  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open("foodcost-clock", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("kv");
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) => {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const req = fn(db.transaction("kv", mode).objectStore("kv"));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
  };
  return {
    get: (k) => run("readonly", (s) => s.get(k)),
    put: (k, v) => run("readwrite", (s) => s.put(v, k)).then(() => undefined),
    del: (k) => run("readwrite", (s) => s.delete(k)).then(() => undefined),
  };
}

/** True where the tablet may keep a list and check a PIN itself: a secure page with the browser's crypto and database. */
export const offlineSupported = (): boolean =>
  secureConnection() && typeof globalThis.crypto?.subtle?.importKey === "function" && typeof indexedDB !== "undefined";

const enc = new TextEncoder();
export const toB64 = (b: ArrayBuffer | Uint8Array) => {
  let s = "";
  for (const x of b instanceof Uint8Array ? b : new Uint8Array(b)) s += String.fromCharCode(x);
  return btoa(s);
};
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** The saved state, encrypted with a key the page can use but never read out (a non-extractable key kept in the browser's database). */
export class Vault {
  #backend: Backend;
  constructor(backend: Backend) {
    this.#backend = backend;
  }
  async #key(): Promise<CryptoKey> {
    const kept = (await this.#backend.get("key")) as CryptoKey | undefined;
    if (kept) return kept;
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    await this.#backend.put("key", key);
    return key;
  }
  async load(): Promise<Saved | null> {
    const blob = (await this.#backend.get("state")) as { iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer } | undefined;
    if (!blob) return null;
    try {
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: blob.iv }, await this.#key(), blob.data);
      return JSON.parse(new TextDecoder().decode(plain)) as Saved;
    } catch {
      return null;
    }
  }
  async save(saved: Saved): Promise<void> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await this.#key(), enc.encode(JSON.stringify(saved)));
    await this.#backend.put("state", { iv, data });
  }
  /** The screen was removed or the saved list is no longer trusted: the list and the queue go. */
  async wipe(): Promise<void> {
    await this.#backend.del("state");
    await this.#backend.del("key");
  }
}

export const emptySaved = (): Saved => ({
  people: [],
  entries: [],
  validUntil: 0,
  fetchedAt: 0,
  status: {},
  queue: [],
  problems: [],
  locks: {},
});

/** What a contact with the server gives the tablet: the new list replaces the old, the queue and the problems stay. */
export function withList(
  saved: Saved | null,
  list: { people: Person[]; entries: Entry[]; validUntil: number; status: Record<string, Doing> },
  now: number,
): Saved {
  const base = saved ?? emptySaved();
  return { ...base, people: list.people, entries: list.entries, validUntil: list.validUntil, fetchedAt: now, status: list.status };
}

async function derive(pin: string, e: Entry): Promise<Uint8Array<ArrayBuffer>> {
  const base = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: fromB64(e.salt), iterations: e.iterations },
    base,
    256,
  );
  return new Uint8Array(bits);
}

export type Tried =
  { ok: true; verifier: Uint8Array<ArrayBuffer> } | { ok: false; reason: "wrong" | "locked" | "none"; triesLeft?: number; until?: number };

/**
 * Checks a typed PIN against the saved list. Five wrong tries lock that person on this tablet for ten minutes. The tablet cannot know
 * of wrong tries at other kiosks, which is why the server checks every queued punch again by its signature.
 */
export async function tryPin(saved: Saved, personId: string, pin: string, now: number): Promise<Tried> {
  const e = saved.entries.find((x) => x.id === personId);
  if (!e) return { ok: false, reason: "none" };
  const lock = saved.locks[personId];
  if (lock && lock.until > now) return { ok: false, reason: "locked", until: lock.until };
  const verifier = await derive(pin, e);
  const check = toB64(await crypto.subtle.digest("SHA-256", verifier));
  if (check === e.check) {
    delete saved.locks[personId];
    return { ok: true, verifier };
  }
  const fails = (lock?.fails ?? 0) + 1;
  if (fails >= LOCK_TRIES) {
    saved.locks[personId] = { fails: 0, until: now + LOCK_MS };
    return { ok: false, reason: "locked", until: now + LOCK_MS };
  }
  saved.locks[personId] = { fails, until: 0 };
  return { ok: false, reason: "wrong", triesLeft: LOCK_TRIES - fails };
}

/** The signature the server recomputes: HMAC-SHA256 under what the PIN derives, over the punch's own fields. */
export async function signPunch(
  verifier: Uint8Array<ArrayBuffer>,
  p: { eventId: string; staffId: string; action: Action; at: number },
): Promise<string> {
  const key = await crypto.subtle.importKey("raw", verifier, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toB64(await crypto.subtle.sign("HMAC", key, enc.encode(`${p.eventId}|${p.staffId}|${p.action}|${p.at}`)));
}

/** Why no more punches may be queued, or null. */
export function queueRefusal(saved: Saved, now: number): "full" | "old" | "expired" | null {
  if (now > saved.validUntil) return "expired";
  if (saved.queue.length >= QUEUE_MAX) return "full";
  const oldest = saved.queue[0];
  return oldest && now - oldest.at > QUEUE_MAX_AGE_MS ? "old" : null;
}

/** What a person is doing: the last contact's answer with the queued punches laid over it. */
export function doingNow(saved: Saved, id: string): Doing {
  let d: Doing = saved.status[id] ?? "out";
  for (const p of saved.queue)
    if (p.staffId === id) d = p.action === "in" || p.action === "break_end" ? "in" : p.action === "break_start" ? "break" : "out";
  return d;
}
