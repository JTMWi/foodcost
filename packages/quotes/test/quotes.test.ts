import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError, withCompany, type CompanyScope, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addContact,
  answerQuote,
  copyQuote,
  deleteQuote,
  getQuote,
  listQuotes,
  saveQuote,
  sendQuote,
  withdrawQuote,
  type DishLookup,
} from "../src/index.ts";
import { world } from "./setup.ts";

const NOW = Date.UTC(2026, 11, 19, 10);
const TODAY = "2026-12-19";
const BY = { userId: "u1" };
/** The menu, as the route would answer: a lasagne at 12.00 with VAT in it (net 10.71), cost 3.10 a portion. */
const dishes: DishLookup = async (ids, audience) =>
  new Map(
    ids
      .filter((id) => id === "lasagne")
      .map((id) => [id, { name: "Lasagne", unitCents: audience === "private" ? 1200 : 1071, vatPercent: 12, costCents: 310 }]),
  );

for (const target of TARGETS) {
  describe(`quotes on ${target.name}`, () => {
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
    let contactId = "";
    let quoteId = "";
    const input = (over: Record<string, unknown> = {}) => ({
      contactId,
      siteId: "a-site",
      audience: "private",
      service: "served",
      title: "Anniversary dinner",
      eventDay: "2027-01-16",
      eventMinute: 19 * 60,
      guests: 40,
      validUntil: "2026-12-31",
      depositPercent: 30,
      lines: [
        { kind: "dish", menuItemId: "lasagne", qty: 40, heading: "Mains" },
        { kind: "fee", name: "Waiters", qty: 2, unitCents: 6000, vatPercent: 21 },
        { kind: "discount", name: "Regular guest", qty: 1, unitCents: -2000, vatPercent: 12 },
      ],
      ...over,
    });

    beforeAll(async () => {
      ({ db, close } = await world(target));
      contactId = (
        await a((s) => addContact(s, { name: "Eva Peeters", business: "Peeters BV", vatNumber: "be 0123.456.789", language: "fr" }, NOW))
      ).id;
    });
    afterAll(async () => close());

    it("keeps contacts tidy and refuses a wrong address", async () => {
      const c = await a((s) => addContact(s, { name: "  Jan   Claes ", email: "jan@example.com" }, NOW));
      expect(c.name).toBe("Jan Claes");
      expect(c.language).toBe("nl");
      expect(await refused(a((s) => addContact(s, { name: "X", email: "nope" })))).toBe("That email address is not right.");
      expect(await refused(a((s) => addContact(s, { name: "" })))).toBe("Type the name of the person to make the quote for.");
      const eva = await a((s) => getQuoteContact(s));
      expect(eva).toBe("BE0123456789");
    });

    it("saves a draft with menu prices, numbers it, and hides costs from a reader without cost rights", async () => {
      quoteId = await a((s) => saveQuote(s, input(), BY, dishes, undefined, NOW));
      const staff = await a((s) => getQuote(s, quoteId, { withCosts: true, today: TODAY }));
      expect(staff.number).toBe("Q2026-0001");
      expect(staff.status).toBe("draft");
      expect(staff.language).toBe("fr"); // the contact's language
      // 40 x 12.00 + 2 x 60.00 - 20.00 = 580.00 with VAT in the prices.
      expect(staff.totals.totalCents).toBe(48000 + 12000 - 2000);
      expect(staff.depositCents).toBe(17400);
      // Cost 40 x 3.10 = 124.00 against a net price of 409.. + ... worked: net = 41071 + 9917 - 0 = 50988 -> 24.3 %
      expect(staff.costCents).toBe(12400);
      expect(staff.foodCostPercent).toBe(24.3);
      const cook = await a((s) => getQuote(s, quoteId, { withCosts: false, today: TODAY }));
      expect(cook.costCents).toBeUndefined();
      expect(JSON.stringify(cook)).not.toContain("costCents");
      expect((await a((s) => saveQuote(s, input(), BY, dishes, undefined, NOW + 1000))) && 1).toBe(1);
      expect((await a((s) => listQuotes(s, { today: TODAY }))).map((q) => q.number).sort()).toEqual(["Q2026-0001", "Q2026-0002"]);
      expect(await b((s) => listQuotes(s, { today: TODAY }))).toEqual([]);
    });

    it("writes only the lines that changed", async () => {
      const before = await a((s) => getQuote(s, quoteId, { withCosts: true, today: TODAY }));
      const lines = before.lines.map((l) => ({
        id: l.id,
        kind: l.kind,
        heading: l.heading,
        menuItemId: l.menuItemId,
        name: l.name,
        qty: l.qty,
        unitCents: l.unitCents,
        vatPercent: l.vatPercent,
        note: l.note,
      }));
      lines[1]!.qty = 3;
      await a((s) => saveQuote(s, input({ lines }), BY, dishes, quoteId, NOW + 5000));
      const after = await a((s) => getQuote(s, quoteId, { withCosts: true, today: TODAY }));
      expect(after.lines.map((l) => l.id)).toEqual(before.lines.map((l) => l.id));
      expect(after.lines[1]!.qty).toBe(3);
      expect(after.totals.totalCents).toBe(48000 + 18000 - 2000);
      await a((s) =>
        saveQuote(s, input({ lines: lines.slice(0, 2).map((l, i) => (i === 1 ? { ...l, qty: 2 } : l)) }), BY, dishes, quoteId, NOW + 6000),
      );
      expect((await a((s) => getQuote(s, quoteId, { withCosts: false, today: TODAY }))).lines).toHaveLength(2);
    });

    it("refuses what is not a sound quote", async () => {
      expect(await refused(a((s) => saveQuote(s, input({ lines: "none" }), BY, dishes, undefined, NOW)))).toBe("Add at least one line.");
      expect(
        await refused(
          a((s) =>
            saveQuote(s, input({ lines: [{ kind: "free", name: "x", qty: 1, unitCents: -5, vatPercent: 6 }] }), BY, dishes, undefined, NOW),
          ),
        ),
      ).toBe("Only a discount can be below zero.");
      expect(
        await refused(a((s) => saveQuote(s, input({ lines: [{ kind: "dish", menuItemId: "gone", qty: 1 }] }), BY, dishes, undefined, NOW))),
      ).toBe("That dish is not on the menu any more.");
      expect(await refused(a((s) => saveQuote(s, input({ siteId: "b-site" }), BY, dishes, undefined, NOW)))).toBe("Choose the site.");
      expect(await refused(a((s) => saveQuote(s, input({ contactId: "nobody" }), BY, dishes, undefined, NOW)))).toBe(
        "That contact is gone.",
      );
    });

    it("sends versions that never change, and says when nothing changed", async () => {
      const day = "2026-12-19";
      const bare = await a((s) => saveQuote(s, input({ validUntil: null, lines: [] }), BY, dishes, undefined, NOW));
      expect(await refused(a((s) => sendQuote(s, bare, BY, { name: "Trattoria" }, day, NOW)))).toBe(
        "Add at least one line before sending.",
      );
      await a((s) => saveQuote(s, input({ validUntil: null }), BY, dishes, bare, NOW));
      expect(await refused(a((s) => sendQuote(s, bare, BY, { name: "Trattoria" }, day, NOW)))).toBe("Choose how long the offer is open.");
      await a((s) => saveQuote(s, input({ validUntil: "2026-12-01" }), BY, dishes, bare, NOW));
      expect(await refused(a((s) => sendQuote(s, bare, BY, { name: "Trattoria" }, day, NOW)))).toBe(
        "The last day of the offer has passed. Choose a later day.",
      );

      const v1 = await a((s) => sendQuote(s, quoteId, BY, { name: "Trattoria" }, day, NOW + 10_000));
      expect(v1.version).toBe(1);
      expect(v1.hash).toMatch(/^[0-9a-f]{64}$/);
      const row = await a((s) => s.selectFrom("quote_versions").selectAll().where("quote_id", "=", quoteId).executeTakeFirstOrThrow());
      const snap = JSON.parse(row.snapshot) as Record<string, unknown>;
      // What the customer sees: no cost anywhere, and the keys are only these.
      expect(Object.keys(snap).sort()).toEqual([
        "audience",
        "contact",
        "deposit",
        "event",
        "language",
        "lines",
        "note",
        "number",
        "seller",
        "service",
        "title",
        "totals",
        "validUntil",
        "version",
      ]);
      expect(row.snapshot).not.toMatch(/cost/i);
      expect(snap.version).toBe(1);
      expect(await refused(a((s) => sendQuote(s, quoteId, BY, { name: "Trattoria" }, day, NOW + 20_000)))).toBe(
        "Nothing changed since version 1 was sent.",
      );

      // A sent version is locked by the database itself.
      const attempts: ((s: CompanyScope) => Promise<unknown>)[] = [
        (s: CompanyScope) => s.updateTable("quote_versions").set({ hash: "x" }).where("quote_id", "=", quoteId).execute(),
        (s: CompanyScope) => s.deleteFrom("quote_versions").where("quote_id", "=", quoteId).execute(),
      ];
      for (const q of attempts) await expect(a(q)).rejects.toThrow(/cannot be changed/);

      // Editing after sending keeps what the customer saw until it is sent again.
      await a((s) => saveQuote(s, input({ guests: 45 }), BY, dishes, quoteId, NOW + 30_000));
      const edited = await a((s) => getQuote(s, quoteId, { withCosts: false, today: day }));
      expect(edited.status).toBe("sent");
      expect(edited.changedSinceSent).toBe(true);
      const v2 = await a((s) => sendQuote(s, quoteId, BY, { name: "Trattoria" }, day, NOW + 40_000));
      expect(v2.version).toBe(2);
      expect(v2.hash).not.toBe(v1.hash);
      expect((await a((s) => getQuote(s, quoteId, { withCosts: false, today: day }))).changedSinceSent).toBe(false);
    });

    it("records the answer once, refuses a late yes, and shows an ended offer as expired", async () => {
      expect((await a((s) => getQuote(s, quoteId, { withCosts: false, today: "2027-01-02" }))).status).toBe("expired");
      expect((await a((s) => listQuotes(s, { today: "2027-01-02", status: "expired" }))).map((q) => q.id)).toEqual([quoteId]);
      expect(
        await refused(
          a((s) => answerQuote(s, quoteId, { answer: "accepted", name: "Eva" }, { userId: "u1", source: "staff" }, "2027-01-02", NOW)),
        ),
      ).toBe("This offer ended on 2026-12-31. Choose a later day and send it again.");
      expect(
        await refused(a((s) => answerQuote(s, quoteId, { answer: "accepted" }, { userId: "u1", source: "staff" }, "2026-12-20", NOW))),
      ).toBe("Whose yes is this? Type the name.");
      await a((s) =>
        answerQuote(
          s,
          quoteId,
          { answer: "accepted", name: "Eva Peeters", message: "Thank you" },
          { userId: "u1", source: "staff" },
          "2026-12-20",
          NOW + 50_000,
        ),
      );
      const done = await a((s) => getQuote(s, quoteId, { withCosts: false, today: "2026-12-20" }));
      expect(done.status).toBe("accepted");
      expect(done.answer).toMatchObject({ answer: "accepted", name: "Eva Peeters", source: "staff" });
      expect(
        await refused(a((s) => answerQuote(s, quoteId, { answer: "declined" }, { userId: "u1", source: "staff" }, "2026-12-20", NOW))),
      ).toBe("Only a quote that was sent can be answered.");
      expect(await refused(a((s) => saveQuote(s, input(), BY, dishes, quoteId, NOW)))).toBe(
        "This quote was answered or closed. Make a copy to change it.",
      );
    });

    it("lets a never-sent draft go, keeps what was sent, and copies into a new draft", async () => {
      const fresh = await a((s) => saveQuote(s, input(), BY, dishes, undefined, NOW + 60_000));
      await a((s) => deleteQuote(s, fresh));
      expect((await a((s) => listQuotes(s, { today: TODAY }))).map((q) => q.id)).not.toContain(fresh);
      expect(await refused(a((s) => deleteQuote(s, quoteId)))).toBe("A quote that was sent is kept. Withdraw it instead.");
      const copy = await a((s) => copyQuote(s, quoteId, BY, dishes, TODAY, NOW + 70_000));
      const c = await a((s) => getQuote(s, copy, { withCosts: false, today: TODAY }));
      expect(c.status).toBe("draft");
      expect(c.validUntil).toBe("2027-01-02");
      expect(c.totals.totalCents).toBe(58000);
      expect(c.version).toBe(0);
      // Sent, then taken back.
      await a((s) => sendQuote(s, copy, BY, { name: "Trattoria" }, TODAY, NOW + 80_000));
      await a((s) => withdrawQuote(s, copy));
      expect((await a((s) => getQuote(s, copy, { withCosts: false, today: TODAY }))).status).toBe("withdrawn");
      const gone = await a((s) => answerQuote(s, copy, { answer: "declined" }, { userId: "u1", source: "staff" }, TODAY, NOW)).catch(
        (e: unknown) => e,
      );
      expect(gone).toBeInstanceOf(InputError);
    });
  });
}

async function getQuoteContact(s: CompanyScope) {
  return (await s.selectFrom("quote_contacts").select("vat_number").where("name", "=", "Eva Peeters").executeTakeFirstOrThrow()).vat_number;
}
