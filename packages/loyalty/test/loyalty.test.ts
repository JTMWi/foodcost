import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError, sealerFromKey, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  adjust,
  balanceOf,
  cleanCode,
  earn,
  eraseGuest,
  exportGuest,
  expirePoints,
  getProgram,
  guestByCode,
  guestByKey,
  joinGuest,
  nightly,
  newCode,
  redeem,
  replaceCard,
  reverseSale,
  setConsent,
  setProgram,
  unitsFor,
  cleanProgram,
  type Program,
} from "../src/index.ts";
import { world } from "./setup.ts";

const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
const DAY = 24 * 3600 * 1000;
const T0 = Date.UTC(2026, 11, 19, 10);
const PROGRAM = {
  mode: "points",
  centsPerUnit: 100,
  rewards: [{ id: "coffee", name: "A free coffee", cost: 10, kind: "item", menuItemId: "m1" }],
};

describe("a card code", () => {
  it("is 128 random bits with a check character, and is read back however it was typed", () => {
    const code = newCode();
    expect(code).toMatch(/^FC1-[0-9A-Z]{27}$/);
    expect(newCode()).not.toBe(code);
    expect(cleanCode(code)).toBe(code);
    expect(cleanCode(` ${code.toLowerCase().replace("FC1-", "fc1 ")} `)).toBe(code);
  });
  it("refuses a code with one character changed, and anything that is not a code", () => {
    const code = newCode();
    const bad = code.slice(0, 8) + (code[8] === "A" ? "B" : "A") + code.slice(9);
    expect(cleanCode(bad)).toBeNull();
    for (const x of ["", "hello", "https://example.com/FC1", 42, null, "FC1-" + "0".repeat(26)]) expect(cleanCode(x)).toBeNull();
  });
});

describe("what a sale earns", () => {
  const points = cleanProgram({ mode: "points", centsPerUnit: 100 });
  const stamps = cleanProgram({ mode: "stamps", minSaleCents: 500 });
  it("is a point for each whole euro, or one stamp for a sale over the minimum", () => {
    expect(unitsFor(points, 1899)).toBe(18);
    expect(unitsFor(points, 99)).toBe(0);
    expect(unitsFor(stamps, 500)).toBe(1);
    expect(unitsFor(stamps, 499)).toBe(0);
    expect(unitsFor(points, -500)).toBe(0);
  });
  it("refuses a program that is not right, naming the field", () => {
    const field = (input: unknown) => {
      try {
        cleanProgram(input);
      } catch (e) {
        return (e as InputError).field;
      }
    };
    expect(field({ mode: "levels" })).toBe("mode");
    expect(field({ centsPerUnit: 0 })).toBe("centsPerUnit");
    expect(field({ rewards: [{ name: "x", kind: "item", cost: 5 }] })).toBe("rewards");
    expect(field({ rewards: [{ name: "x", kind: "percent", cost: 5, percent: 101 }] })).toBe("rewards");
    expect(field({ accountIdleMonths: 0 })).toBe("accountIdleMonths");
  });
});

for (const target of TARGETS) {
  describe(`the loyalty card on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const b = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "b", fn);
    const refused = async (p: Promise<unknown>) => {
      const err = await p.then(
        () => null,
        (e: unknown) => e,
      );
      expect(err, String(err)).toBeInstanceOf(InputError);
      return (err as InputError).message;
    };
    const join = (over: Record<string, unknown> = {}) =>
      a((s) =>
        joinGuest(
          s,
          sealer,
          { firstName: "Mina", email: "mina@example.com", points: true, promotions: false, textVersion: "2026-12", ...over },
          T0,
        ),
      );
    let program: Program;

    beforeAll(async () => {
      ({ db, close } = await world(target));
      program = await a((s) => setProgram(s, PROGRAM, T0));
    });
    afterAll(async () => close());

    it("keeps the rules as a setting and answers the starting rules before any are saved", async () => {
      expect(program.rewards).toHaveLength(1);
      expect((await a((s) => getProgram(s))).rewards[0]!.name).toBe("A free coffee");
      expect((await b((s) => getProgram(s))).mode).toBe("points");
      expect((await b((s) => getProgram(s))).rewards).toEqual([]);
    });

    it("joins only with the points box ticked, and keeps the two choices apart", async () => {
      expect(await refused(join({ points: false }))).toMatch(/Tick the box/);
      expect(await refused(join({ points: undefined }))).toMatch(/Tick the box/);
      expect(await refused(join({ email: "not an address" }))).toMatch(/email address/);
      expect(await refused(join({ textVersion: "" }))).toMatch(/words/);
      const j = await join({ promotions: true });
      const view = await a((s) => guestByKey(s, sealer, j.key));
      expect(view).toMatchObject({ firstName: "Mina", email: "mina@example.com", code: j.code, promotions: true });
      await a((s) => setConsent(s, j.guestId, "promotions", false, "2026-12", "page", T0 + 1000));
      expect((await a((s) => guestByKey(s, sealer, j.key)))!.promotions).toBe(false);
      await a((s) => setConsent(s, j.guestId, "promotions", true, "2026-12", "page", T0 + 2000));
      expect((await a((s) => guestByKey(s, sealer, j.key)))!.promotions).toBe(true);
    });

    it("keeps the name, email and code sealed, and finds a card only by what was scanned or by the page key", async () => {
      const j = await join();
      const raw = await a((s) => s.selectFrom("loyalty_guests").selectAll().where("id", "=", j.guestId).executeTakeFirstOrThrow());
      expect(JSON.stringify(raw)).not.toMatch(/Mina|mina@example/);
      const card = await a((s) => s.selectFrom("loyalty_cards").selectAll().where("guest_id", "=", j.guestId).executeTakeFirstOrThrow());
      expect(JSON.stringify(card)).not.toContain(j.code);
      expect(JSON.stringify(card)).not.toContain(j.key);
      expect(await a((s) => guestByCode(s, sealer, j.code.toLowerCase()))).toEqual({ guestId: j.guestId, firstName: "Mina" });
      expect(await a((s) => guestByCode(s, sealer, newCode()))).toBeNull();
      // The code is not the key: a page is never opened by a code.
      expect(await a((s) => guestByKey(s, sealer, j.code))).toBeNull();
      expect(await a((s) => guestByKey(s, sealer, "short"))).toBeNull();
      // Another business sees nothing.
      expect(await b((s) => guestByCode(s, sealer, j.code))).toBeNull();
      expect(await b((s) => guestByKey(s, sealer, j.key))).toBeNull();
    });

    it("counts a sale once, however often it is sent, and gives a stamp once a day", async () => {
      const j = await join();
      expect(await a((s) => earn(s, j.guestId, { saleId: "s1", totalCents: 1899, at: T0 }))).toEqual({
        units: 18,
        balance: 18,
        duplicate: false,
      });
      expect(await a((s) => earn(s, j.guestId, { saleId: "s1", totalCents: 1899, at: T0 }))).toEqual({
        units: 0,
        balance: 18,
        duplicate: true,
      });
      expect(await a((s) => balanceOf(s, j.guestId))).toBe(18);
      const stamps = cleanProgram({ mode: "stamps", minSaleCents: 500 });
      const k = await join();
      expect((await a((s) => earn(s, k.guestId, { saleId: "t1", totalCents: 800, at: T0 }, stamps))).units).toBe(1);
      expect((await a((s) => earn(s, k.guestId, { saleId: "t2", totalCents: 900, at: T0 + 3600_000 }, stamps))).units).toBe(0);
      expect((await a((s) => earn(s, k.guestId, { saleId: "t3", totalCents: 900, at: T0 + DAY }, stamps))).units).toBe(1);
    });

    it("takes a refund back once, and a reward off once per request", async () => {
      const j = await join();
      await a((s) => earn(s, j.guestId, { saleId: "r1", totalCents: 1500, at: T0 }));
      expect(await a((s) => reverseSale(s, j.guestId, "r1"))).toBe(0);
      expect(await a((s) => reverseSale(s, j.guestId, "r1"))).toBe(0);
      expect(await refused(a((s) => redeem(s, j.guestId, "coffee", "e1", { at: T0 })))).toMatch(/costs 10; the guest has 0/);
      await a((s) => earn(s, j.guestId, { saleId: "r2", totalCents: 2500, at: T0 }));
      expect(await a((s) => redeem(s, j.guestId, "coffee", "e1", { at: T0 }))).toEqual({ balance: 15, duplicate: false });
      expect(await a((s) => redeem(s, j.guestId, "coffee", "e1", { at: T0 }))).toEqual({ balance: 15, duplicate: true });
      expect(await refused(a((s) => redeem(s, j.guestId, "tea", "e2")))).toMatch(/not on the list/);
    });

    it("corrects a balance only with a reason and never below zero", async () => {
      const j = await join();
      expect(await refused(a((s) => adjust(s, j.guestId, 5, "", "u1")))).toMatch(/why/);
      expect(await refused(a((s) => adjust(s, j.guestId, 0, "because", "u1")))).toMatch(/whole number/);
      expect(await a((s) => adjust(s, j.guestId, 5, "Forgot to scan", "u1", T0))).toBe(5);
      expect(await refused(a((s) => adjust(s, j.guestId, -6, "Mistake", "u1")))).toMatch(/below zero/);
    });

    it("erases a guest: the card stops, the name and email go, and the counts stay with no one's name", async () => {
      const j = await join();
      await a((s) => earn(s, j.guestId, { saleId: "x1", totalCents: 1000, at: T0 }));
      const file = await a((s) => exportGuest(s, sealer, j.guestId));
      expect(file.guest).toMatchObject({ firstName: "Mina", email: "mina@example.com" });
      expect(file.cards[0]!.code).toBe(j.code);
      expect(file.consents.map((c) => c.purpose).sort()).toEqual(["points", "promotions"]);
      expect(file.ledger).toHaveLength(1);
      await a((s) => eraseGuest(s, j.guestId, T0 + 5));
      await a((s) => eraseGuest(s, j.guestId, T0 + 6));
      expect(await a((s) => guestByCode(s, sealer, j.code))).toBeNull();
      expect(await a((s) => guestByKey(s, sealer, j.key))).toBeNull();
      const row = await a((s) => s.selectFrom("loyalty_guests").selectAll().where("id", "=", j.guestId).executeTakeFirstOrThrow());
      expect(row).toMatchObject({ first_name_sealed: null, email_sealed: null });
      expect(Number(row.closed_at)).toBe(T0 + 5);
      expect(await a((s) => s.selectFrom("loyalty_cards").select("id").where("guest_id", "=", j.guestId).execute())).toEqual([]);
      expect(await a((s) => s.selectFrom("loyalty_consents").select("id").where("guest_id", "=", j.guestId).execute())).toEqual([]);
      expect(await a((s) => s.selectFrom("loyalty_ledger").select("id").where("guest_id", "=", j.guestId).execute())).toHaveLength(1);
      expect(await refused(a((s) => earn(s, j.guestId, { saleId: "x2", totalCents: 100 })))).toMatch(/closed/);
      expect(await refused(a((s) => exportGuest(s, sealer, j.guestId)))).toMatch(/closed/);
    });

    it("erases a guest who takes the points consent back, and not one who only drops promotions", async () => {
      const j = await join({ promotions: true });
      await a((s) => setConsent(s, j.guestId, "promotions", false, "2026-12"));
      expect(await a((s) => guestByKey(s, sealer, j.key))).not.toBeNull();
      await a((s) => setConsent(s, j.guestId, "points", false, "2026-12"));
      expect(await a((s) => guestByKey(s, sealer, j.key))).toBeNull();
      expect(await refused(a((s) => setConsent(s, j.guestId, "promotions", true, "2026-12")))).toMatch(/closed/);
    });

    it("replaces a lost card: the new code and key work and the old ones do not", async () => {
      const j = await join();
      const n = await a((s) => replaceCard(s, sealer, j.guestId, T0 + 10));
      expect(await a((s) => guestByCode(s, sealer, j.code))).toBeNull();
      expect(await a((s) => guestByKey(s, sealer, j.key))).toBeNull();
      expect(await a((s) => guestByCode(s, sealer, n.code))).toMatchObject({ guestId: j.guestId });
      expect((await a((s) => guestByKey(s, sealer, n.key)))!.code).toBe(n.code);
    });

    it("expires unused points and closes idle cards by the program's own months", async () => {
      const short = await a((s) => setProgram(s, { ...PROGRAM, pointsExpireMonths: 12, accountIdleMonths: 24 }, T0));
      const old = await join();
      const fresh = await join();
      await a((s) => earn(s, old.guestId, { saleId: "o1", totalCents: 3000, at: T0 }, short));
      await a((s) => earn(s, fresh.guestId, { saleId: "f1", totalCents: 3000, at: T0 + 400 * DAY }, short));
      // 13 months on: the old balance goes, the fresh one stays; nobody is erased yet.
      let now = T0 + 395 * DAY;
      const day = async (fn: () => Promise<unknown>) => fn();
      await day(async () => expect(await a((s) => expirePoints(s, now, short))).toBeGreaterThanOrEqual(1));
      expect(await a((s) => balanceOf(s, old.guestId))).toBe(0);
      expect(await a((s) => expirePoints(s, now, short))).toBe(0); // the same night twice changes nothing
      // 25 months on: the idle one is erased, the active one is not.
      now = T0 + 760 * DAY;
      await a((s) => earn(s, fresh.guestId, { saleId: "f2", totalCents: 1000, at: now - DAY }, short));
      const done = await a((s) => nightly(s, now));
      expect(done.erased).toBeGreaterThanOrEqual(1);
      expect(await a((s) => guestByKey(s, sealer, old.key))).toBeNull();
      expect(await a((s) => guestByKey(s, sealer, fresh.key))).not.toBeNull();
    });
  });
}
