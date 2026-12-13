import { createHash, createHmac, pbkdf2Sync, randomBytes, webcrypto } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  doingNow,
  emptySaved,
  LOCK_MS,
  QUEUE_MAX,
  QUEUE_MAX_AGE_MS,
  queueRefusal,
  signPunch,
  tryPin,
  Vault,
  withList,
  type Backend,
  type Entry,
  type Saved,
} from "../src/modes/clock/offline.ts";

/* What a tablet does with no connection: check a PIN against a saved check value, sign a punch, keep the list unreadable, and stop in time. */
beforeEach(() => vi.stubGlobal("crypto", webcrypto));

const memory = (): Backend & { map: Map<string, unknown> } => {
  const map = new Map<string, unknown>();
  return { map, get: async (k) => map.get(k), put: async (k, v) => void map.set(k, v), del: async (k) => void map.delete(k) };
};
/** An entry made the way the server makes it (packages/shifts/src/pin.ts): PBKDF2-HMAC-SHA256, 32 bytes, check = SHA-256 of that. */
function entryOf(id: string, pin: string, iterations = 1000): { entry: Entry; verifier: Buffer } {
  const salt = randomBytes(16);
  const verifier = pbkdf2Sync(pin, salt, iterations, 32, "sha256");
  return {
    entry: { id, salt: salt.toString("base64"), check: createHash("sha256").update(verifier).digest("base64"), iterations },
    verifier,
  };
}
const T = 1_800_000_000_000;
const saved = (entries: Entry[]): Saved => ({
  ...emptySaved(),
  people: entries.map((e) => ({ id: e.id, name: e.id })),
  entries,
  validUntil: T + 48 * 3_600_000,
  status: {},
});

describe("checking a PIN on the tablet", () => {
  it("accepts the right PIN with the same key the server holds, and refuses a wrong one", async () => {
    const { entry, verifier } = entryOf("ann", "90413");
    const s = saved([entry]);
    const ok = await tryPin(s, "ann", "90413", T);
    expect(ok.ok).toBe(true);
    expect(ok.ok && Buffer.from(ok.verifier).equals(verifier)).toBe(true);
    expect(await tryPin(s, "ann", "90414", T)).toMatchObject({ ok: false, reason: "wrong", triesLeft: 4 });
    expect(await tryPin(s, "zed", "90413", T)).toMatchObject({ ok: false, reason: "none" });
  });

  it("locks a person on this tablet for ten minutes after five wrong tries, and a right PIN clears the count", async () => {
    const s = saved([entryOf("ann", "90413").entry]);
    for (let i = 0; i < 4; i++) await tryPin(s, "ann", "00000", T + i);
    expect(await tryPin(s, "ann", "90413", T + 10)).toMatchObject({ ok: true });
    for (let i = 0; i < 4; i++) await tryPin(s, "ann", "00000", T + 20 + i);
    expect(await tryPin(s, "ann", "00000", T + 30)).toMatchObject({ ok: false, reason: "locked", until: T + 30 + LOCK_MS });
    expect(await tryPin(s, "ann", "90413", T + 40)).toMatchObject({ ok: false, reason: "locked" });
    expect(await tryPin(s, "ann", "90413", T + 30 + LOCK_MS)).toMatchObject({ ok: true });
  });
});

describe("signing a punch", () => {
  it("matches what the server recomputes, field by field", async () => {
    const { entry, verifier } = entryOf("ann", "90413");
    const tried = await tryPin(saved([entry]), "ann", "90413", T);
    if (!tried.ok) throw new Error("PIN refused");
    const punch = { eventId: "ev-0001-abcd", staffId: "ann", action: "in" as const, at: T };
    const want = createHmac("sha256", verifier).update("ev-0001-abcd|ann|in|1800000000000").digest("base64");
    expect(await signPunch(tried.verifier, punch)).toBe(want);
    expect(await signPunch(tried.verifier, { ...punch, at: T + 1 })).not.toBe(want);
  });
});

describe("the saved list", () => {
  it("is kept encrypted, comes back whole, and is gone once wiped", async () => {
    const backend = memory();
    const vault = new Vault(backend);
    const s = withList(
      null,
      { people: [{ id: "ann", name: "Ann M." }], entries: [entryOf("ann", "90413").entry], validUntil: T, status: { ann: "in" } },
      T,
    );
    s.queue.push({ eventId: "e1", staffId: "ann", name: "Ann M.", action: "out", at: T, sig: "x" });
    await vault.save(s);
    const blob = backend.map.get("state") as { data: ArrayBuffer };
    expect(Buffer.from(blob.data).toString("utf8")).not.toContain("Ann M.");
    expect(Buffer.from(blob.data).toString("latin1")).not.toContain(s.entries[0]!.check);
    // The key is one the page can use and not read out.
    expect((backend.map.get("key") as CryptoKey).extractable).toBe(false);
    expect(await new Vault(backend).load()).toEqual(s);
    await vault.wipe();
    expect(await new Vault(backend).load()).toBeNull();
    expect(backend.map.size).toBe(0);
  });

  it("is lost, not misread, when what is stored was changed", async () => {
    const backend = memory();
    const vault = new Vault(backend);
    await vault.save(saved([]));
    const blob = backend.map.get("state") as { iv: Uint8Array; data: ArrayBuffer };
    new Uint8Array(blob.data)[3]! ^= 1;
    expect(await vault.load()).toBeNull();
  });

  it("keeps the queue and the problems when a new list arrives", () => {
    const s = saved([]);
    s.queue.push({ eventId: "e1", staffId: "ann", name: "Ann", action: "in", at: T, sig: "x" });
    s.problems.push({ eventId: "e0", name: "Bob", action: "in", at: T, message: "no" });
    const n = withList(s, { people: [], entries: [], validUntil: T + 5, status: {} }, T + 1);
    expect([n.queue.length, n.problems.length, n.validUntil, n.fetchedAt]).toEqual([1, 1, T + 5, T + 1]);
  });
});

describe("the limits", () => {
  it("stops when the saved list is older than 48 hours, when 200 punches wait, or when the oldest is over 72 hours old", () => {
    const s = saved([]);
    expect(queueRefusal(s, T)).toBeNull();
    expect(queueRefusal(s, s.validUntil + 1)).toBe("expired");
    const punch = (at: number) => ({ eventId: `e${at}`, staffId: "ann", name: "Ann", action: "in" as const, at, sig: "x" });
    s.queue = Array.from({ length: QUEUE_MAX }, (_, i) => punch(T + i));
    expect(queueRefusal(s, T + 1000)).toBe("full");
    s.queue = [punch(T - QUEUE_MAX_AGE_MS - 1)];
    s.validUntil = T + QUEUE_MAX_AGE_MS * 2;
    expect(queueRefusal(s, T)).toBe("old");
    s.queue = [punch(T - QUEUE_MAX_AGE_MS)];
    expect(queueRefusal(s, T)).toBeNull();
  });

  it("works out what a person is doing from the last contact and the punches waiting", () => {
    const s = saved([]);
    s.status = { ann: "in", bob: "out" };
    const p = (staffId: string, action: "in" | "break_start" | "break_end" | "out", at: number) => ({
      eventId: `${staffId}${at}`,
      staffId,
      name: staffId,
      action,
      at,
      sig: "x",
    });
    expect(doingNow(s, "ann")).toBe("in");
    s.queue = [p("ann", "break_start", 1), p("bob", "in", 2)];
    expect([doingNow(s, "ann"), doingNow(s, "bob"), doingNow(s, "cy")]).toEqual(["break", "in", "out"]);
    s.queue.push(p("ann", "break_end", 3), p("ann", "out", 4));
    expect(doingNow(s, "ann")).toBe("out");
  });
});
