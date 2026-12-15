import { createHash, createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  checkPin,
  clearPin,
  clockAction,
  clockStatus,
  giveOneTimePin,
  offlineEntries,
  pinStatus,
  PIN_LOCK_MS,
  PIN_LOCKS_MS,
  PIN_SETTINGS,
  punchSignatureOk,
  punchText,
  setPin,
  weakPin,
} from "../src/index.ts";
import { world } from "./setup.ts";

/* Clock-in PINs (ADR 0029, phase 3). A few hundred rounds only: the real count is a setting, and the test is about the rules. */
PIN_SETTINGS.iterations = 1000;
const T0 = Date.UTC(2027, 0, 4, 9);

describe("which PINs are refused", () => {
  it.each([
    ["1111", /same digit/],
    ["000000", /same digit/],
    ["1234", /in a row/],
    ["4321", /in a row/],
    ["123456", /in a row/],
    ["2580", /many people/],
    ["12", /4 to 6 digits/],
    ["1234567", /4 to 6 digits/],
    ["12a4", /digits only/],
  ])("%s", (pin, why) => {
    expect(weakPin(pin)).toMatch(why);
  });
  it.each(["2847", "90413", "718305"])("accepts %s", (pin) => {
    expect(weakPin(pin)).toBeNull();
  });
});

for (const target of TARGETS) {
  describe(`PINs on ${target.name}`, () => {
    let db: Db;
    let admin: Awaited<ReturnType<typeof world>>["admin"];
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const b = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "b", fn);
    beforeAll(async () => {
      ({ db, admin, close } = await world(target));
    }, 60_000);
    afterAll(async () => close());

    it("keeps only a salted check value, never the PIN, and checks the right one", async () => {
      await a((s) => setPin(s, "ann-a", "2847", { now: T0 }));
      const row = await admin.kysely.selectFrom("staff_pins").selectAll().where("staff_id", "=", "ann-a").executeTakeFirstOrThrow();
      expect(JSON.stringify(row)).not.toContain("2847");
      expect(Buffer.from(row.verifier, "base64")).toHaveLength(32);
      expect(row.iterations).toBe(1000);
      expect(row.digits).toBe(4);
      expect(await a((s) => checkPin(s, "ann-a", "2847", T0))).toMatchObject({ ok: true, digits: 4, mustChange: false });
      expect(await a((s) => pinStatus(s, "ann-a", T0))).toMatchObject({ set: true, digits: 4, mustChange: false });
      // The same PIN for another person has another salt, so another value.
      await a((s) => setPin(s, "bob-a", "2847", { now: T0 }));
      const bob = await admin.kysely.selectFrom("staff_pins").select("verifier").where("staff_id", "=", "bob-a").executeTakeFirstOrThrow();
      expect(bob.verifier).not.toBe(row.verifier);
    });

    it("refuses a weak PIN, a person who is gone and a person who has no PIN", async () => {
      await expect(a((s) => setPin(s, "cy-a", "1111"))).rejects.toThrow(/too easy/);
      await expect(a((s) => setPin(s, "gone-a", "2847"))).rejects.toThrow(/staff list/);
      expect(await a((s) => checkPin(s, "cy-a", "2847", T0))).toEqual({ ok: false, reason: "none" });
    });

    it("locks after five wrong tries for ten minutes, then lets the right PIN in; a right PIN resets the count", async () => {
      await a((s) => setPin(s, "cy-a", "90413", { now: T0 }));
      for (let i = 1; i <= 4; i++)
        expect(await a((s) => checkPin(s, "cy-a", "00000", T0 + i))).toMatchObject({
          ok: false,
          reason: "wrong",
          triesLeft: 5 - i,
          justLocked: false,
        });
      // A right PIN on the fifth try clears the four.
      expect(await a((s) => checkPin(s, "cy-a", "90413", T0 + 10))).toMatchObject({ ok: true });
      for (let i = 1; i <= 4; i++) await a((s) => checkPin(s, "cy-a", "00000", T0 + 20 + i));
      const fifth = await a((s) => checkPin(s, "cy-a", "00000", T0 + 30));
      expect(fifth).toMatchObject({ ok: false, reason: "wrong", justLocked: true, lockedUntil: T0 + 30 + PIN_LOCK_MS });
      // Locked: even the right PIN is refused, at any kiosk, and the count does not grow.
      expect(await a((s) => checkPin(s, "cy-a", "90413", T0 + 60_000))).toMatchObject({ ok: false, reason: "locked" });
      expect((await a((s) => pinStatus(s, "cy-a", T0 + 60_000))).lockedUntil).toBe(T0 + 30 + PIN_LOCK_MS);
      // Ten minutes later it is released.
      expect(await a((s) => checkPin(s, "cy-a", "90413", T0 + 30 + PIN_LOCK_MS + 1))).toMatchObject({ ok: true });
      expect(await a((s) => checkPin(s, "cy-a", "00000", T0 + 30 + PIN_LOCK_MS + 2))).toMatchObject({ ok: false, triesLeft: 4 });
    });

    it("locks longer each time in a row: ten minutes, an hour, then a day; a right PIN starts again", async () => {
      expect(PIN_LOCKS_MS).toEqual([600_000, 3_600_000, 86_400_000]);
      await a((s) => setPin(s, "cy-a", "90413", { now: T0 }));
      // Five wrong tries from `at` on; the answer of the fifth says until when.
      const lockAt = async (at: number) => {
        let last = await a((s) => checkPin(s, "cy-a", "00000", at));
        for (let i = 1; i < 5; i++) last = await a((s) => checkPin(s, "cy-a", "00000", at + i));
        return last;
      };
      let at = T0 + 1000;
      for (const lasts of [600_000, 3_600_000, 86_400_000, 86_400_000]) {
        expect(await lockAt(at)).toMatchObject({ justLocked: true, lockedUntil: at + 4 + lasts });
        // A moment before the end even the right PIN is refused.
        expect(await a((s) => checkPin(s, "cy-a", "90413", at + 4 + lasts - 1))).toMatchObject({ ok: false, reason: "locked" });
        at += 4 + lasts + 1;
      }
      // The right PIN after the lock ended: the next lock is ten minutes again.
      expect(await a((s) => checkPin(s, "cy-a", "90413", at))).toMatchObject({ ok: true });
      expect(await lockAt(at + 10)).toMatchObject({ justLocked: true, lockedUntil: at + 14 + 600_000 });
      // A new PIN (the person's own, or a manager's one-time one) also starts again.
      await a((s) => setPin(s, "cy-a", "90413", { now: at + 20 }));
      expect(await lockAt(at + 30)).toMatchObject({ justLocked: true, lockedUntil: at + 34 + 600_000 });
      await a((s) => setPin(s, "cy-a", "90413", { now: at + 40 }));
    });

    it("gives someone with no login a one-time PIN they must change, and refuses it for someone with a login", async () => {
      const pin = await a((s) => giveOneTimePin(s, "bob-a", T0));
      expect(pin).toMatch(/^\d{6}$/);
      expect(weakPin(pin)).toBeNull();
      expect(await a((s) => checkPin(s, "bob-a", pin, T0))).toMatchObject({ ok: true, mustChange: true });
      await a((s) => setPin(s, "bob-a", "718305", { now: T0 }));
      expect(await a((s) => checkPin(s, "bob-a", "718305", T0))).toMatchObject({ ok: true, mustChange: false });
      await admin.kysely.updateTable("staff").set({ user_id: "u9" }).where("id", "=", "ann-a").execute();
      await expect(a((s) => giveOneTimePin(s, "ann-a"))).rejects.toThrow(/has a login/);
      await admin.kysely.updateTable("staff").set({ user_id: null }).where("id", "=", "ann-a").execute();
    });

    it("a manager clears a PIN: it stops working and the person has none", async () => {
      expect(await a((s) => clearPin(s, "bob-a"))).toBe(true);
      expect(await a((s) => clearPin(s, "bob-a"))).toBe(false);
      expect(await a((s) => checkPin(s, "bob-a", "718305", T0))).toEqual({ ok: false, reason: "none" });
    });

    it("hands a tablet only people with a long enough PIN, as a check value that is not the verifier", async () => {
      await a((s) => setPin(s, "bob-a", "718305", { now: T0 }));
      const entries = await a((s) => offlineEntries(s, ["ann-a", "bob-a", "cy-a"]));
      // ann has 4 digits and cy has 5: both are left out. Only bob's 6 are long enough.
      expect(entries.map((e) => e.id).sort()).toEqual(["bob-a"]);
      const bob = entries.find((e) => e.id === "bob-a")!;
      const row = await admin.kysely
        .selectFrom("staff_pins")
        .select(["verifier", "salt"])
        .where("staff_id", "=", "bob-a")
        .executeTakeFirstOrThrow();
      expect(bob.check).toBe(createHash("sha256").update(Buffer.from(row.verifier, "base64")).digest("base64"));
      expect(bob.check).not.toBe(row.verifier);
      expect(bob.salt).toBe(row.salt);
      expect(JSON.stringify(entries)).not.toContain(row.verifier);
    });

    it("leaves out a one-time PIN, which has to be changed at a kiosk that is online", async () => {
      await a((s) => setPin(s, "cy-a", "718305", { mustChange: true, now: T0 }));
      expect((await a((s) => offlineEntries(s, ["cy-a", "bob-a"]))).map((e) => e.id)).toEqual(["bob-a"]);
      await a((s) => setPin(s, "cy-a", "90413", { now: T0 }));
    });

    it("accepts a queued punch only with a signature made from the right PIN's key", async () => {
      const row = await admin.kysely.selectFrom("staff_pins").select("verifier").where("staff_id", "=", "bob-a").executeTakeFirstOrThrow();
      const punch = { eventId: "q-0001-abcd", staffId: "bob-a", action: "in", at: T0 };
      const sign = (p: typeof punch, key = row.verifier) =>
        createHmac("sha256", Buffer.from(key, "base64")).update(punchText(p)).digest("base64");
      expect(await a((s) => punchSignatureOk(s, punch, sign(punch)))).toBe(true);
      // Another time, another person, another action or another key: refused.
      expect(await a((s) => punchSignatureOk(s, { ...punch, at: T0 + 1 }, sign(punch)))).toBe(false);
      expect(await a((s) => punchSignatureOk(s, { ...punch, staffId: "cy-a" }, sign(punch)))).toBe(false);
      expect(await a((s) => punchSignatureOk(s, { ...punch, action: "out" }, sign(punch)))).toBe(false);
      expect(await a((s) => punchSignatureOk(s, punch, sign(punch, Buffer.alloc(32, 7).toString("base64"))))).toBe(false);
      expect(await a((s) => punchSignatureOk(s, punch, 42))).toBe(false);
      expect(await a((s) => punchSignatureOk(s, { ...punch, staffId: "ann-a" }, sign(punch)))).toBe(false);
    });

    it("keeps a queued punch's own moment and records when it arrived", async () => {
      const made = Date.UTC(2027, 0, 4, 8, 0);
      const arrived = Date.UTC(2027, 0, 4, 20, 0);
      await a((s) =>
        clockAction(
          s,
          { staffId: "bob-a", action: "in", source: "kiosk", eventId: "q-0002-abcd", siteId: "main-a", userId: null, madeAt: made },
          arrived,
        ),
      );
      const ev = await admin.kysely
        .selectFrom("events")
        .select(["at", "recorded_at", "payload"])
        .where("id", "=", "q-0002-abcd")
        .executeTakeFirstOrThrow();
      expect(Number(ev.at)).toBe(made);
      expect(Number(ev.recorded_at)).toBe(arrived);
      expect(JSON.parse(ev.payload)).toMatchObject({ source: "kiosk", queued: true });
      expect((await a((s) => clockStatus(s, "bob-a", arrived))).status).toBe("in");
    });

    it("keeps one business's PINs from another", async () => {
      expect(await b((s) => pinStatus(s, "bob-b"))).toMatchObject({ set: false });
      expect(await b((s) => checkPin(s, "bob-a", "718305", T0))).toEqual({ ok: false, reason: "none" });
      await expect(b((s) => setPin(s, "bob-a", "718305"))).rejects.toThrow(/staff list/);
      expect(await admin.kysely.selectFrom("staff_pins").select("staff_id").where("company_id", "=", "b").execute()).toEqual([]);
    });
  });
}
