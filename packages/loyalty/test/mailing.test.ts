import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError, sealerFromKey, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  audienceSize,
  closeGuest,
  confirmOptIn,
  consentsOf,
  guestsWhoAgreed,
  joinGuest,
  listMailings,
  startMailing,
  startOptIn,
  stopLinkValid,
  stopOffers,
} from "../src/index.ts";
import { world } from "./setup.ts";

const NOW = Date.UTC(2026, 11, 27, 10);
const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
const words = { subject: "Christmas menu", body: "Come and taste our new menu.", language: "nl" };

for (const target of TARGETS) {
  describe(`special offers by mail on ${target.name}`, () => {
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

    const agreed = async (name: string, email: string | undefined, at: number) => {
      const g = await a((s) => joinGuest(s, sealer, { firstName: name, email, points: true }, at));
      if (email) {
        const mail = await a((s) => startOptIn(s, sealer, g.guestId, at));
        await a((s) => confirmOptIn(s, mail.token, at + 1));
      }
      return g;
    };
    let lea = { guestId: "" };
    let tom = { guestId: "" };

    it("has nobody to send to until a guest has agreed in the second step", async () => {
      expect(await a((s) => audienceSize(s))).toBe(0);
      expect(await refused(a((s) => startMailing(s, sealer, words, "u1", NOW)))).toContain("nobody to send this to");
      // A guest who only ticked the box has agreed to nothing.
      await a((s) => joinGuest(s, sealer, { firstName: "Ann", email: "ann@example.com", points: true, promotions: true }, NOW));
      expect(await a((s) => audienceSize(s))).toBe(0);
    });

    it("sends to guests who agreed and have an address, once, with a stop link each", async () => {
      lea = await agreed("Lea", "lea@example.com", NOW + 10);
      tom = await agreed("Tom", "tom@example.com", NOW + 20);
      await a((s) => joinGuest(s, sealer, { firstName: "Nora", points: true }, NOW + 30)); // no address, never agreed
      expect(await a((s) => audienceSize(s))).toBe(2);
      const made = await a((s) => startMailing(s, sealer, words, "u1", NOW + 100));
      expect(made.targets.map((t) => t.email).sort()).toEqual(["lea@example.com", "tom@example.com"]);
      expect(made.targets.find((t) => t.email === "lea@example.com")?.firstName).toBe("Lea");
      expect(new Set(made.targets.map((t) => t.token)).size).toBe(2);
      expect(await a((s) => listMailings(s))).toMatchObject([{ id: made.id, subject: "Christmas menu", recipients: 2, language: "nl" }]);
      expect(await b((s) => listMailings(s))).toEqual([]);
      // The records keep only the hash of a link, never the secret or an address.
      const rows = await a((s) => s.selectFrom("loyalty_mail_sends").selectAll().execute());
      expect(rows).toHaveLength(2);
      for (const t of made.targets) expect(JSON.stringify(rows)).not.toContain(t.token);
      expect(JSON.stringify(rows)).not.toContain("example.com");
    });

    it("refuses an empty subject or message, a too long one and an unknown language", async () => {
      expect(await refused(a((s) => startMailing(s, sealer, { ...words, subject: " " }, "u1", NOW)))).toContain("subject");
      expect(await refused(a((s) => startMailing(s, sealer, { ...words, body: "" }, "u1", NOW)))).toContain("tell your guests");
      expect(await refused(a((s) => startMailing(s, sealer, { ...words, body: "x".repeat(5001) }, "u1", NOW)))).toContain("under 5000");
      expect(await refused(a((s) => startMailing(s, sealer, { ...words, language: "de" }, "u1", NOW)))).toContain(
        "English, Dutch or French",
      );
    });

    it("stops offers for one guest with their own link, and leaves the other guests alone", async () => {
      const made = await a((s) => startMailing(s, sealer, { ...words, subject: "Again" }, "u1", NOW + 200));
      const leaToken = made.targets.find((t) => t.guestId === lea.guestId)!.token;
      expect(await a((s) => stopLinkValid(s, leaToken))).toBe(true);
      expect(await a((s) => stopLinkValid(s, "not-a-token-not-a-token"))).toBe(false);
      expect(await b((s) => stopLinkValid(s, leaToken))).toBe(false); // another business cannot use it
      expect(await a((s) => consentsOf(s, lea.guestId))).toMatchObject({ promotions: true });
      await a((s) => stopOffers(s, leaToken, NOW + 300));
      expect(await a((s) => consentsOf(s, lea.guestId))).toMatchObject({ promotions: false });
      await a((s) => stopOffers(s, leaToken, NOW + 400)); // pressing twice changes nothing more
      expect(await a((s) => guestsWhoAgreed(s, "promotions"))).toEqual([tom.guestId]);
      expect(await a((s) => audienceSize(s))).toBe(1);
      const next = await a((s) => startMailing(s, sealer, { ...words, subject: "Third" }, "u1", NOW + 500));
      expect(next.targets.map((t) => t.guestId)).toEqual([tom.guestId]);
    });

    it("drops the stop links of a guest whose card is closed", async () => {
      const row = await a((s) => s.selectFrom("loyalty_mail_sends").select("id").where("guest_id", "=", tom.guestId).execute());
      expect(row.length).toBeGreaterThan(0);
      await a((s) => closeGuest(s, tom.guestId, "erased", "page", NOW + 600));
      expect(await a((s) => s.selectFrom("loyalty_mail_sends").select("id").where("guest_id", "=", tom.guestId).execute())).toEqual([]);
      expect(await a((s) => audienceSize(s))).toBe(0);
    });
  });
}
