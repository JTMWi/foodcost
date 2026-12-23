import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError, sealerFromKey, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  adjustBalance,
  answerAsk,
  ASK_MINUTES,
  balanceOf,
  closeGuest,
  consentsOf,
  earnFromSale,
  eraseGuest,
  exportGuest,
  expireIdle,
  getProgram,
  confirmOptIn,
  optinState,
  optinWaiting,
  startOptIn,
  guestOfCode,
  guestOfKey,
  guestsWhoAgreed,
  birthdayDue,
  birthdayIn,
  giveBirthday,
  joinGuest,
  listRewards,
  pointsFor,
  PROGRAM_DEFAULTS,
  needsConfirm,
  redeemReward,
  replaceCard,
  startRedeem,
  reverseSale,
  saveProgram,
  saveReward,
  withdrawConsent,
  type Sale,
} from "../src/index.ts";
import { world } from "./setup.ts";

const NOW = Date.UTC(2026, 11, 20, 10);
const DAY = 24 * 3600_000;
const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
const sale = (id: string, cents: number, over: Partial<Sale> = {}): Sale => ({
  saleId: id,
  siteId: "a-site",
  day: "2026-12-20",
  totalCents: cents,
  lines: [{ menuItemId: "lasagne", quantity: 1, cents }],
  ...over,
});

for (const target of TARGETS) {
  describe(`loyalty on ${target.name}`, () => {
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
    beforeAll(async () => {
      ({ db, close } = await world(target));
    });
    afterAll(async () => close());

    it("starts with the standard program and saves only what was sent", async () => {
      expect(await a((s) => getProgram(s))).toEqual(PROGRAM_DEFAULTS);
      const saved = await a((s) => saveProgram(s, { pointsPerUnit: 2, expireMonths: 18 }, NOW));
      expect(saved).toMatchObject({ pointsPerUnit: 2, expireMonths: 18, earnBasis: "euro", emailMode: "optional" });
      expect(await a((s) => getProgram(s))).toEqual(saved);
      expect(await b((s) => getProgram(s))).toEqual(PROGRAM_DEFAULTS); // another business is untouched
      await a((s) => saveProgram(s, { pointsPerUnit: 1, expireMonths: 24 }, NOW));
      expect(await refused(a((s) => saveProgram(s, { expireMonths: 1 })))).toContain("months");
      expect(await refused(a((s) => saveProgram(s, { itemsScope: "certain" })))).toContain("at least one menu item");
    });

    it("works out the points of a sale under each way of earning", () => {
      const lines = [
        { menuItemId: "lasagne", quantity: 2, cents: 2450 },
        { menuItemId: "cola", quantity: 1, cents: 350 },
        { menuItemId: null, quantity: 1, cents: -100 },
      ];
      const p = { ...PROGRAM_DEFAULTS };
      expect(pointsFor({ ...p, earnBasis: "euro" }, { lines })).toBe(28); // 2450 + 350 = 28.00; a discount line earns nothing off
      expect(pointsFor({ ...p, earnBasis: "euro", pointsPerUnit: 2 }, { lines })).toBe(56);
      expect(pointsFor({ ...p, earnBasis: "item" }, { lines })).toBe(4);
      expect(pointsFor({ ...p, earnBasis: "purchase", pointsPerUnit: 5 }, { lines })).toBe(5);
      expect(pointsFor({ ...p, itemsScope: "certain", itemIds: ["cola"] }, { lines })).toBe(3);
    });

    let guest = { guestId: "", code: "", key: "" };
    it("makes a card only for a guest who agreed to points, and asks for what the program asks", async () => {
      expect(await refused(a((s) => joinGuest(s, sealer, { firstName: "Mia" }, NOW)))).toContain("agree to collect points");
      await a((s) => saveProgram(s, { emailMode: "required", birthDateMode: "optional" }, NOW));
      expect(await refused(a((s) => joinGuest(s, sealer, { points: true }, NOW)))).toBe("Type your email address.");
      expect(await refused(a((s) => joinGuest(s, sealer, { points: true, email: "nope" }, NOW)))).toBe("Check the email address.");
      expect(await refused(a((s) => joinGuest(s, sealer, { points: true, email: "m@x.be", birthDate: "2015-01-01" }, NOW)))).toContain(
        "16 or older",
      );
      await a((s) => saveProgram(s, { firstNameMode: "off" }, NOW));
      expect(await refused(a((s) => joinGuest(s, sealer, { points: true, email: "m@x.be", firstName: "Mia" }, NOW)))).toContain(
        "does not ask",
      );
      await a((s) => saveProgram(s, { firstNameMode: "optional", emailMode: "optional", birthDateMode: "off" }, NOW));

      guest = await a((s) => joinGuest(s, sealer, { points: true, promotions: false, firstName: " Mia ", email: "mia@example.com" }, NOW));
      expect(guest.code).toMatch(/^FC1-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
      expect(await a((s) => consentsOf(s, guest.guestId))).toEqual({ points: true, promotions: false });
      // The details are sealed in the table and only the sealed text is there.
      const raw = await a((s) =>
        s.selectFrom("loyalty_guests").select(["first_name", "email"]).where("id", "=", guest.guestId).executeTakeFirstOrThrow(),
      );
      expect(raw.first_name).not.toContain("Mia");
      expect(raw.email).not.toContain("example.com");
    });

    it("opens a card by its code and its page by its key, the same answer for every wrong try, and only in its own business", async () => {
      expect(await a((s) => guestOfCode(s, guest.code.toLowerCase()))).toMatchObject({ guestId: guest.guestId });
      expect(await a((s) => guestOfCode(s, "FC1-AAAA-AAAA-AAAA"))).toBeNull();
      expect(await b((s) => guestOfCode(s, guest.code))).toBeNull();
      expect(await a((s) => guestOfKey(s, guest.code, guest.key))).toBe(guest.guestId);
      expect(await a((s) => guestOfKey(s, guest.code, "wrong"))).toBeNull();
      expect(await b((s) => guestOfKey(s, guest.code, guest.key))).toBeNull();
    });

    it("credits a sale once, gives one stamp a day, and takes it back on a refund", async () => {
      await a((s) => saveProgram(s, { stampsOn: true, stampMinCents: 1000, stampGoal: 5 }, NOW));
      const first = await a((s) => earnFromSale(s, { guestId: guest.guestId, sale: sale("s1", 2450), staffUserId: "u1" }, NOW));
      expect(first).toEqual({ points: 24, stamps: 1, again: false });
      expect(
        await a((s) => earnFromSale(s, { guestId: guest.guestId, sale: sale("s1", 2450), staffUserId: "u1" }, NOW + 1000)),
      ).toMatchObject({ points: 24, stamps: 1, again: true });
      const second = await a((s) => earnFromSale(s, { guestId: guest.guestId, sale: sale("s2", 1500), staffUserId: "u1" }, NOW + 2000));
      expect(second).toEqual({ points: 15, stamps: 0, again: false }); // no second stamp the same day
      expect(await a((s) => balanceOf(s, guest.guestId))).toEqual({ points: 39, stamps: 1 });
      const small = await a((s) =>
        earnFromSale(s, { guestId: guest.guestId, sale: sale("s3", 500, { day: "2026-12-21" }), staffUserId: null }, NOW + DAY),
      );
      expect(small).toEqual({ points: 5, stamps: 0, again: false }); // under the minimum for a stamp
      expect(await a((s) => reverseSale(s, { guestId: guest.guestId, saleId: "s1", staffUserId: "u1" }, NOW + 3000))).toEqual({
        points: -24,
        stamps: -1,
      });
      expect(await a((s) => reverseSale(s, { guestId: guest.guestId, saleId: "s1", staffUserId: "u1" }, NOW + 4000))).toEqual({
        points: 0,
        stamps: 0,
      });
      expect(await a((s) => balanceOf(s, guest.guestId))).toEqual({ points: 20, stamps: 0 });
    });

    it("never stores what was bought", async () => {
      const rows = await a((s) => s.selectFrom("loyalty_ledger").selectAll().where("guest_id", "=", guest.guestId).execute());
      expect(rows.length).toBeGreaterThan(0);
      expect(JSON.stringify(rows)).not.toContain("lasagne");
    });

    it("takes a reward only for a card that can pay for it", async () => {
      const reward = await a((s) =>
        saveReward(s, { name: "Free dessert", kind: "item", menuItemId: "tiramisu", cost: 50 }, undefined, NOW),
      );
      expect(
        await refused(a((s) => redeemReward(s, { guestId: guest.guestId, rewardId: reward.id, siteId: "a-site", staffUserId: "u1" }, NOW))),
      ).toBe("This guest has 20 points and the reward costs 50.");
      const cheap = await a((s) => saveReward(s, { name: "10% off", kind: "percent", percent: 10, cost: 15 }, undefined, NOW));
      const out = await a((s) =>
        redeemReward(s, { guestId: guest.guestId, rewardId: cheap.id, siteId: "a-site", staffUserId: "u1" }, NOW + 5000),
      );
      expect(out.balance).toEqual({ points: 5, stamps: 0 });
      await a((s) => saveReward(s, { active: false }, cheap.id));
      expect((await a((s) => listRewards(s, true))).map((r) => r.name)).toEqual(["Free dessert"]);
      expect(
        await refused(a((s) => redeemReward(s, { guestId: guest.guestId, rewardId: cheap.id, siteId: null, staffUserId: "u1" }))),
      ).toBe("That reward is not on offer.");
    });

    it("corrects a balance only with a note and a person", async () => {
      expect(
        await refused(a((s) => adjustBalance(s, { guestId: guest.guestId, points: 10, siteId: null, note: "", staffUserId: "u1" }))),
      ).toContain("Say why");
      expect(
        await refused(
          a((s) => adjustBalance(s, { guestId: guest.guestId, points: 10, siteId: null, note: "Forgot to scan", staffUserId: null })),
        ),
      ).toContain("signed in");
      const done = await a((s) =>
        adjustBalance(s, { guestId: guest.guestId, points: 10, siteId: null, note: "Forgot to scan", staffUserId: "u1" }, NOW + 6000),
      );
      expect(done.points).toBe(15);
    });

    it("keeps one balance per site when the business asks for it", async () => {
      await a((s) => saveProgram(s, { shareSites: false }));
      await a((s) =>
        adjustBalance(s, { guestId: guest.guestId, points: 7, siteId: "a-site", note: "Other site test", staffUserId: "u1" }, NOW + 7000),
      );
      expect((await a((s) => balanceOf(s, guest.guestId, "a-site"))).points).toBe(12); // 24 + 15 + 5 - 24 - 15 + 7 at the site; the 10 typed without a site is not counted here
      expect((await a((s) => balanceOf(s, guest.guestId, "elsewhere"))).points).toBe(0);
      await a((s) => saveProgram(s, { shareSites: true }));
    });

    it("refuses to change or remove a line of the ledger or of the consent log", async () => {
      for (const table of ["loyalty_ledger", "loyalty_consents"] as const) {
        await expect(a((s) => s.updateTable(table).set({ at: 1 }).where("guest_id", "=", guest.guestId).execute())).rejects.toThrow(
          /append-only/,
        );
        await expect(a((s) => s.deleteFrom(table).where("guest_id", "=", guest.guestId).execute())).rejects.toThrow(/append-only/);
      }
    });

    it("keeps promotions to the guests who agreed, and stops them when the guest takes it back", async () => {
      expect(await a((s) => guestsWhoAgreed(s, "promotions"))).toEqual([]);
      const mail = await a((s) => startOptIn(s, sealer, guest.guestId, NOW + 7000));
      expect(await a((s) => guestsWhoAgreed(s, "promotions"))).toEqual([]); // asked, not yet agreed
      await a((s) => confirmOptIn(s, mail.token, NOW + 8000));
      expect(await a((s) => guestsWhoAgreed(s, "promotions"))).toEqual([guest.guestId]);
      expect(await b((s) => guestsWhoAgreed(s, "promotions"))).toEqual([]);
      await a((s) => withdrawConsent(s, guest.guestId, "promotions", "page", NOW + 9000));
      expect(await a((s) => guestsWhoAgreed(s, "promotions"))).toEqual([]);
      expect(await a((s) => consentsOf(s, guest.guestId))).toEqual({ points: true, promotions: false });
    });

    it("gives a lost phone a new card and stops the old one", async () => {
      const fresh = await a((s) => replaceCard(s, guest.guestId, NOW + 10_000));
      expect(await a((s) => guestOfCode(s, guest.code))).toBeNull();
      expect(await a((s) => guestOfKey(s, guest.code, guest.key))).toBeNull();
      expect(await a((s) => guestOfKey(s, fresh.code, fresh.key))).toBe(guest.guestId);
      guest = { guestId: guest.guestId, ...fresh };
    });

    it("tells a guest everything held about them, in the guest's own words", async () => {
      const all = await a((s) => exportGuest(s, sealer, guest.guestId));
      expect(all.guest).toMatchObject({ firstName: "Mia", email: "mia@example.com", birthDate: null, closedAt: null });
      expect(all.consents.map((c) => `${c.purpose}:${c.given}`)).toEqual(["points:true", "promotions:true", "promotions:false"]);
      expect(all.ledger.map((l) => l.kind)).toContain("redeem");
      expect(JSON.stringify(all)).not.toContain("lasagne");
    });

    it("lets the points go and closes the card after the months without a visit, and warns no one it does not have to", async () => {
      const other = await a((s) => joinGuest(s, sealer, { points: true, firstName: "Tom" }, NOW));
      await a((s) => earnFromSale(s, { guestId: other.guestId, sale: sale("t1", 3000), staffUserId: null }, NOW));
      expect(await a((s) => expireIdle(s, NOW + 20 * 31 * DAY))).toBe(0); // under 24 months
      const closed = await a((s) => expireIdle(s, NOW + 25 * 31 * DAY));
      expect(closed).toBe(2); // Mia and Tom: neither came back
      expect(await a((s) => balanceOf(s, other.guestId))).toEqual({ points: 0, stamps: 0 });
      const row = await a((s) => s.selectFrom("loyalty_guests").selectAll().where("id", "=", other.guestId).executeTakeFirstOrThrow());
      expect(row).toMatchObject({ first_name: null, email: null, closed_why: "expired" });
      expect(await a((s) => guestOfCode(s, other.code))).toBeNull();
      expect(await refused(a((s) => earnFromSale(s, { guestId: other.guestId, sale: sale("t2", 1000), staffUserId: null })))).toBe(
        "This card is closed.",
      );
      expect(await a((s) => expireIdle(s, NOW + 26 * 31 * DAY))).toBe(0);
    });

    it("counts special offers only after the guest opens the link in the mail (double opt-in)", async () => {
      const g = await a((s) => joinGuest(s, sealer, { points: true, promotions: true, firstName: "Ann", email: "ann@example.com" }, NOW));
      expect(g.promotionsAsked).toBe(true);
      expect(await a((s) => consentsOf(s, g.guestId))).toEqual({ points: true, promotions: false });
      const mail = await a((s) => startOptIn(s, sealer, g.guestId, NOW + 1000));
      expect(mail).toMatchObject({ email: "ann@example.com", firstName: "Ann" });
      expect(await a((s) => optinState(s, g.guestId, NOW + 2000))).toEqual({ pending: true, hasEmail: true });
      // the secret itself is not kept
      const kept = await a((s) => s.selectFrom("loyalty_optins").selectAll().where("guest_id", "=", g.guestId).execute());
      expect(JSON.stringify(kept)).not.toContain(mail.token);
      // asking again at once is refused, after ten minutes it makes a new link and the old one stops
      expect(await refused(a((s) => startOptIn(s, sealer, g.guestId, NOW + 60_000)))).toMatch(/a moment ago/);
      const second = await a((s) => startOptIn(s, sealer, g.guestId, NOW + 11 * 60_000));
      expect(await a((s) => optinWaiting(s, mail.token, NOW + 12 * 60_000))).toBe(false);
      expect(await a((s) => optinWaiting(s, second.token, NOW + 12 * 60_000))).toBe(true);
      // looking at the link changes nothing; another business cannot use it
      expect(await b((s) => optinWaiting(s, second.token, NOW + 12 * 60_000))).toBe(false);
      expect(await a((s) => consentsOf(s, g.guestId))).toEqual({ points: true, promotions: false });
      await a((s) => confirmOptIn(s, second.token, NOW + 13 * 60_000));
      expect(await a((s) => consentsOf(s, g.guestId))).toEqual({ points: true, promotions: true });
      expect(await a((s) => optinState(s, g.guestId, NOW + 14 * 60_000))).toEqual({ pending: false, hasEmail: true });
      // a link works once
      expect(await refused(a((s) => confirmOptIn(s, second.token, NOW + 14 * 60_000)))).toMatch(/used or has run out/);
      const log = (await a((s) => exportGuest(s, sealer, g.guestId))).consents.filter((c) => c.purpose === "promotions");
      expect(log.map((c) => `${c.given}:${c.how}`)).toEqual(["true:email"]);
      // taking it back clears the link and stops the offers
      await a((s) => withdrawConsent(s, g.guestId, "promotions", "page", NOW + 15 * 60_000));
      expect(await a((s) => consentsOf(s, g.guestId))).toEqual({ points: true, promotions: false });
    });

    it("lets a link run out after seven days, and refuses one for a closed card or a card with no address", async () => {
      const g = await a((s) => joinGuest(s, sealer, { points: true, promotions: true, email: "old@example.com" }, NOW));
      const mail = await a((s) => startOptIn(s, sealer, g.guestId, NOW));
      expect(await a((s) => optinWaiting(s, mail.token, NOW + 8 * DAY))).toBe(false);
      expect(await a((s) => optinState(s, g.guestId, NOW + 8 * DAY))).toEqual({ pending: false, hasEmail: true });
      const again = await a((s) => startOptIn(s, sealer, g.guestId, NOW + 9 * DAY));
      await a((s) => eraseGuest(s, g.guestId, "request", NOW + 9 * DAY + 1));
      expect(await a((s) => optinWaiting(s, again.token, NOW + 9 * DAY + 2))).toBe(false);
      expect(await refused(a((s) => startOptIn(s, sealer, g.guestId, NOW + 10 * DAY)))).toBe("This card is closed.");
      const bare = await a((s) => joinGuest(s, sealer, { points: true }, NOW));
      expect(await refused(a((s) => startOptIn(s, sealer, bare.guestId, NOW)))).toMatch(/no email address/);
      expect(await refused(a((s) => joinGuest(s, sealer, { points: true, promotions: true }, NOW)))).toMatch(/need your email address/);
    });

    it("does not count a yes to special offers that was written without the mail step", async () => {
      const g = await a((s) => joinGuest(s, sealer, { points: true, email: "x@example.com" }, NOW));
      await a((s) =>
        s
          .insertInto("loyalty_consents", {
            id: "old-yes",
            guest_id: g.guestId,
            purpose: "promotions",
            text_version: 1,
            given: 1,
            how: "page",
            at: NOW + 5,
          })
          .execute(),
      );
      expect(await a((s) => consentsOf(s, g.guestId))).toEqual({ points: true, promotions: false });
      expect((await a((s) => guestsWhoAgreed(s, "promotions"))).includes(g.guestId)).toBe(false);
    });

    it("erases a guest on request and keeps the ledger without a name", async () => {
      const one = await a((s) => joinGuest(s, sealer, { points: true, promotions: true, firstName: "Eve", email: "eve@example.com" }, NOW));
      await a((s) => earnFromSale(s, { guestId: one.guestId, sale: sale("e1", 1000), staffUserId: null }, NOW));
      await a((s) => eraseGuest(s, one.guestId, "request", NOW + 1000));
      const row = await a((s) => s.selectFrom("loyalty_guests").selectAll().where("id", "=", one.guestId).executeTakeFirstOrThrow());
      expect(row).toMatchObject({ first_name: null, email: null, birth_date: null, closed_why: "erased" });
      expect(await a((s) => consentsOf(s, one.guestId))).toEqual({ points: false, promotions: false });
      expect(await a((s) => guestsWhoAgreed(s, "promotions"))).toEqual([]);
      expect((await a((s) => exportGuest(s, sealer, one.guestId))).guest.email).toBeNull();
    });

    it("closes the card when points are withdrawn", async () => {
      const one = await a((s) => joinGuest(s, sealer, { points: true, email: "w@example.com" }, NOW));
      await a((s) => withdrawConsent(s, one.guestId, "points", "page", NOW + 1000));
      expect(await a((s) => guestOfCode(s, one.code))).toBeNull();
      const row = await a((s) =>
        s.selectFrom("loyalty_guests").select(["email", "closed_why"]).where("id", "=", one.guestId).executeTakeFirstOrThrow(),
      );
      expect(row).toEqual({ email: null, closed_why: "withdrawn" });
      await a((s) => closeGuest(s, one.guestId, "expired", "expiry", NOW + 2000)); // closing again keeps the first reason
      const again = await a((s) =>
        s.selectFrom("loyalty_guests").select("closed_why").where("id", "=", one.guestId).executeTakeFirstOrThrow(),
      );
      expect(again.closed_why).toBe("withdrawn");
    });
    it("gives the birthday points once a year, within a week of the birthday, and never shows the birth date", async () => {
      expect(await refused(a((s) => saveProgram(s, { birthdayPoints: 50 }, NOW)))).toContain("ask for the birth date");
      await a((s) => saveProgram(s, { birthDateMode: "optional", birthdayPoints: 50 }, NOW));
      const june = await a((s) => joinGuest(s, sealer, { points: true, birthDate: "1990-12-24" }, NOW)); // 4 days from NOW (20 Dec)
      const nobirth = await a((s) => joinGuest(s, sealer, { points: true }, NOW));
      const far = await a((s) => joinGuest(s, sealer, { points: true, birthDate: "1990-06-01" }, NOW));
      expect(await a((s) => birthdayDue(s, sealer, june.guestId, NOW))).toEqual({ points: 50 });
      expect(await a((s) => birthdayDue(s, sealer, nobirth.guestId, NOW))).toBeNull();
      expect(await a((s) => birthdayDue(s, sealer, far.guestId, NOW))).toBeNull();
      expect(await refused(a((s) => giveBirthday(s, sealer, { guestId: far.guestId, siteId: null, staffUserId: "u" }, NOW)))).toContain(
        "no birthday reward",
      );
      const before = await a((s) => balanceOf(s, june.guestId));
      const after = await a((s) => giveBirthday(s, sealer, { guestId: june.guestId, siteId: null, staffUserId: "u" }, NOW));
      expect(after.points).toBe(before.points + 50);
      // Once for this year: not due again, and a second try is refused without adding a line.
      expect(await a((s) => birthdayDue(s, sealer, june.guestId, NOW + DAY))).toBeNull();
      expect(
        await refused(a((s) => giveBirthday(s, sealer, { guestId: june.guestId, siteId: null, staffUserId: "u" }, NOW + DAY))),
      ).toContain("no birthday reward");
      // The next year it is due again.
      expect(await a((s) => birthdayDue(s, sealer, june.guestId, Date.UTC(2027, 11, 22, 10)))).toEqual({ points: 50 });
      // The ledger line holds the year and no birth date.
      const line = await a((s) =>
        s
          .selectFrom("loyalty_ledger")
          .selectAll()
          .where("guest_id", "=", june.guestId)
          .where("kind", "=", "birthday")
          .executeTakeFirstOrThrow(),
      );
      expect(line).toMatchObject({ points: 50, day: "2026", note: "Birthday" });
      expect(JSON.stringify(line)).not.toContain("1990");
      // A program with the reward switched off offers nothing.
      await a((s) => saveProgram(s, { birthdayPoints: 0 }, NOW));
      expect(await a((s) => birthdayDue(s, sealer, nobirth.guestId, NOW))).toBeNull();
      await a((s) => saveProgram(s, { birthDateMode: "off" }, NOW));
    });

    it("finds a birthday across the turn of the year and puts 29 February on the 28th in a common year", async () => {
      await a((s) => saveProgram(s, { birthDateMode: "optional", birthdayPoints: 20 }, NOW));
      const jan = await a((s) => joinGuest(s, sealer, { points: true, birthDate: "1985-01-03" }, NOW));
      expect(await a((s) => birthdayDue(s, sealer, jan.guestId, Date.UTC(2026, 11, 29, 10)))).toEqual({ points: 20 }); // 5 days before 3 Jan
      const leap = await a((s) => joinGuest(s, sealer, { points: true, birthDate: "2000-02-29" }, NOW));
      expect(await a((s) => birthdayDue(s, sealer, leap.guestId, Date.UTC(2027, 1, 27, 10)))).toEqual({ points: 20 });
      expect(birthdayIn("2000-02-29", 2027)).toBe(Date.UTC(2027, 1, 28));
      expect(birthdayIn("2000-02-29", 2028)).toBe(Date.UTC(2028, 1, 29));
      expect(birthdayIn("nonsense", 2027)).toBeNull();
      await a((s) => saveProgram(s, { birthdayPoints: 0 }, NOW));
      await a((s) => saveProgram(s, { birthDateMode: "off" }, NOW));
    });

    it("holds a big reward back until the guest confirms: one open ask, answered once, used once, gone after ten minutes", async () => {
      const g = await a((s) => joinGuest(s, sealer, { points: true, email: "big@x.be" }, NOW));
      await a((s) => adjustBalance(s, { guestId: g.guestId, points: 100, siteId: null, note: "Start", staffUserId: "u1" }, NOW));
      const big = await a((s) => saveReward(s, { name: "Big", kind: "percent", percent: 100, cost: 40 }, undefined, NOW));
      const small = await a((s) => saveReward(s, { name: "Small", kind: "percent", percent: 10, cost: 5 }, undefined, NOW));
      const one = { guestId: g.guestId, siteId: null, staffUserId: "u1" };
      // Switch at 0 (never): nothing waits.
      expect(needsConfirm(await a((s) => getProgram(s)), big)).toBe(false);
      await a((s) => saveProgram(s, { confirmFrom: 40 }, NOW));
      expect(needsConfirm(await a((s) => getProgram(s)), big)).toBe(true);
      expect(needsConfirm(await a((s) => getProgram(s)), small)).toBe(false);
      expect("done" in (await a((s) => startRedeem(s, { ...one, rewardId: small.id }, NOW)))).toBe(true);
      // The reward function itself refuses a big one with no ask, so no caller can skip the guest.
      expect(await refused(a((s) => redeemReward(s, { ...one, rewardId: big.id }, NOW)))).toContain("confirm");
      const first = await a((s) => startRedeem(s, { ...one, rewardId: big.id }, NOW));
      if (!("waiting" in first)) throw new Error("expected an ask");
      const ask = first.waiting.ask;
      expect(ask.expiresAt).toBe(NOW + ASK_MINUTES * 60_000);
      expect((await a((s) => balanceOf(s, g.guestId))).points).toBe(95);
      expect(await refused(a((s) => redeemReward(s, { ...one, rewardId: big.id, askId: ask.id }, NOW)))).toContain("not confirmed");
      // Another guest cannot answer it.
      const other = await a((s) => joinGuest(s, sealer, { points: true, email: "o@x.be" }, NOW));
      await refused(a((s) => answerAsk(s, other.guestId, ask.id, true, NOW)));
      await a((s) => answerAsk(s, g.guestId, ask.id, true, NOW + 1000));
      await refused(a((s) => answerAsk(s, g.guestId, ask.id, false, NOW + 2000))); // answered once
      expect((await a((s) => redeemReward(s, { ...one, rewardId: big.id, askId: ask.id }, NOW + 3000))).balance.points).toBe(55);
      expect(await refused(a((s) => redeemReward(s, { ...one, rewardId: big.id, askId: ask.id }, NOW + 4000)))).toContain("not confirmed");
      // An ask for one reward cannot pay for another, and a confirmed ask runs out.
      const again = await a((s) => startRedeem(s, { ...one, rewardId: big.id }, NOW + 5000));
      if (!("waiting" in again)) throw new Error("expected an ask");
      await a((s) => answerAsk(s, g.guestId, again.waiting.ask.id, true, NOW + 6000));
      const late = NOW + 5000 + (ASK_MINUTES * 60 + 1) * 1000;
      expect(await refused(a((s) => redeemReward(s, { ...one, rewardId: big.id, askId: again.waiting.ask.id }, late)))).toContain(
        "run out",
      );
      await a((s) => saveProgram(s, { confirmFrom: 0 }, NOW));
      expect(await refused(a((s) => saveProgram(s, { confirmFrom: -1 })))).toContain("whole number");
    });
  });
}
