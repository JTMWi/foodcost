import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { checkGiftCard, cleanCode, issueGiftCard, listGiftCards, useGiftCard, voidGiftCard } from "../src/index.ts";

describe("a gift card's code", () => {
  it("is read the way people type it", () => {
    expect(cleanCode("abcd-efgh jklm")).toBe("ABCDEFGHJKLM");
  });
});

for (const target of TARGETS) {
  describe(`gift cards on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const b = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "b", fn);

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      for (const id of ["a", "b"])
        await admin.kysely
          .insertInto("companies")
          .values({
            id,
            name: id,
            slug: id,
            country: "BE",
            currency: "EUR",
            prices_include_tax: 1,
            enterprise_number: null,
            employer_number: null,
          })
          .execute();
    });
    afterAll(async () => close());

    it("keeps only a hash of the code, spends it once per event, gives it back, and is never shown to another business", async () => {
      const made = await a((s) => issueGiftCard(s, { amountCents: 5000, userId: null, note: " Birthday " }, 1000));
      expect(made.code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
      const stored = JSON.stringify(await admin.kysely.selectFrom("gift_cards").selectAll().execute());
      expect(stored).not.toContain(cleanCode(made.code));
      expect(await a((s) => checkGiftCard(s, made.code, 2000))).toEqual({
        last4: made.last4,
        balanceCents: 5000,
        expiresAt: null,
        usable: true,
        reason: null,
      });
      expect(await b((s) => checkGiftCard(s, made.code, 2000))).toBeNull();

      const spend = (eventId: string, cents: number, back = false) =>
        a((s) => useGiftCard(s, { code: made.code, amountCents: cents, back, eventId, siteId: null, at: 3000 }));
      expect(await spend("e1", 1800)).toBe("recorded");
      expect(await spend("e1", 1800)).toBe("duplicate");
      expect((await a((s) => checkGiftCard(s, made.code, 4000)))?.balanceCents).toBe(3200);
      expect(await spend("e2", 800, true)).toBe("recorded");
      expect((await a((s) => checkGiftCard(s, made.code, 4000)))?.balanceCents).toBe(4000);
      expect(
        await a((s) => useGiftCard(s, { code: "AAAA-BBBB-CCCC", amountCents: 100, back: false, eventId: "e3", siteId: null, at: 1 })),
      ).toBe("unknown");

      // A card that turns out short is recorded as it happened and shows as overdrawn, never refused after the sale was signed.
      expect(await spend("e4", 9000)).toBe("recorded");
      const [row] = await a((s) => listGiftCards(s, 5000));
      expect(row).toMatchObject({ balanceCents: -5000, issuedCents: 5000, state: "overdrawn", note: "Birthday" });
      expect(await a((s) => checkGiftCard(s, made.code, 5000))).toMatchObject({ balanceCents: 0, usable: false });
    });

    it("refuses a card that is too small or too big or already expired, ends at its last day, and stops paying once cancelled", async () => {
      await expect(a((s) => issueGiftCard(s, { amountCents: 50, userId: null }, 1))).rejects.toThrow(/at least 1.00/);
      await expect(a((s) => issueGiftCard(s, { amountCents: 100_000_01, userId: null }, 1))).rejects.toThrow(/at most/);
      await expect(a((s) => issueGiftCard(s, { amountCents: 1000, expiresAt: 5, userId: null }, 10))).rejects.toThrow(/already past/);
      const dated = await a((s) => issueGiftCard(s, { amountCents: 1000, expiresAt: 100, userId: null }, 10));
      expect(await a((s) => checkGiftCard(s, dated.code, 99))).toMatchObject({ usable: true, expiresAt: 100 });
      expect(await a((s) => checkGiftCard(s, dated.code, 100))).toMatchObject({ usable: false, reason: "This card is no longer valid." });
      const plain = await a((s) => issueGiftCard(s, { amountCents: 1000, userId: null }, 10));
      const id = (await a((s) => listGiftCards(s, 11))).find((c) => c.last4 === plain.last4)!.id;
      await a((s) => voidGiftCard(s, id, 20));
      await a((s) => voidGiftCard(s, id, 30));
      expect(await a((s) => checkGiftCard(s, plain.code, 40))).toMatchObject({ usable: false, reason: "This card was cancelled." });
      await expect(a((s) => voidGiftCard(s, "nope", 1))).rejects.toThrow(/not here/);
    });
  });
}
