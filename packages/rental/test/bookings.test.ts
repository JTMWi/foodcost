import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError, sealerFromKey, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addBlock,
  bookingFigures,
  checkAvailability,
  deleteBooking,
  eraseCustomer,
  getBooking,
  getCustomer,
  listCustomers,
  saveAsset,
  saveBooking,
  saveCustomer,
  setBookingStatus,
} from "../src/index.ts";
import { world } from "./setup.ts";

const H = 3_600_000;
const D = 24 * H;
// A Monday morning in winter; Brussels is one hour ahead of UTC.
const MON = Date.UTC(2026, 11, 21, 8);
const NOW = Date.UTC(2026, 11, 20, 10);
const BY = { userId: "u1" };
const PRICE = { mayPrice: true };
const NO_PRICE = { mayPrice: false };
const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));

for (const target of TARGETS) {
  describe(`rental bookings on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const b = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "b", fn);
    const refused = async (p: Promise<unknown>, field?: string, words?: RegExp) => {
      const err = await p.then(
        () => null,
        (e: unknown) => e,
      );
      expect(err, String(err)).toBeInstanceOf(InputError);
      if (field) expect((err as InputError).field).toBe(field);
      if (words) expect((err as InputError).message).toMatch(words);
    };
    let chairs = "";
    let van = "";
    let ann = "";
    beforeAll(async () => {
      ({ db, close } = await world(target));
      chairs = await a((s) =>
        saveAsset(
          s,
          { siteId: "a-site", name: "Chair", kind: "quantity", quantity: 10, rates: [{ per: "day", priceCents: 150 }] },
          PRICE,
          undefined,
          NOW,
        ),
      );
      van = await a((s) =>
        saveAsset(
          s,
          {
            siteId: "a-site",
            name: "Van",
            kind: "single",
            quantity: 1,
            bufferMinutes: 60,
            rates: [
              { per: "day", priceCents: 9000 },
              { per: "hour", priceCents: 2000 },
            ],
          },
          PRICE,
          undefined,
          NOW,
        ),
      );
      ann = await a((s) =>
        saveCustomer(s, sealer, { kind: "person", name: "Ann", email: "ann@example.com", phone: "0470 00 00 00" }, undefined, NOW),
      );
    }, 60_000);
    afterAll(async () => close());

    const book = (over: Record<string, unknown> = {}, opts = PRICE) =>
      a((s) =>
        saveBooking(
          s,
          { customerId: ann, siteId: "a-site", from: MON, to: MON + D, lines: [{ assetId: chairs, qty: 4 }], ...over },
          opts,
          BY,
          undefined,
          NOW,
        ),
      );

    it("keeps a customer's contact details sealed", async () => {
      const row = await a((s) => s.selectFrom("rental_customers").selectAll().where("id", "=", ann).executeTakeFirstOrThrow());
      expect(row.name).toBe("Ann");
      expect(row.email).not.toContain("ann@example.com");
      expect(row.phone).not.toContain("0470");
      const open = await a((s) => getCustomer(s, sealer, ann));
      expect(open.email).toBe("ann@example.com");
      expect(open.phone).toBe("0470 00 00 00");
      await b((s) => refused(getCustomer(s, sealer, ann)));
    });

    it("checks a customer's input", async () => {
      await refused(
        a((s) => saveCustomer(s, sealer, { name: " " })),
        "name",
      );
      await refused(
        a((s) => saveCustomer(s, sealer, { name: "X", email: "nope" })),
        "email",
      );
      await refused(
        a((s) => saveCustomer(s, sealer, { kind: "person", name: "X", vatNumber: "BE0123456789" })),
        "vatNumber",
      );
      const biz = await a((s) => saveCustomer(s, sealer, { kind: "business", name: "Acme", vatNumber: "be 0123.456.789" }, undefined, NOW));
      expect((await a((s) => getCustomer(s, sealer, biz))).vatNumber).toBe("BE0123456789");
      expect((await a((s) => listCustomers(s, { search: "acm" }))).map((c) => c.name)).toEqual(["Acme"]);
    });

    let first = "";
    let second = "";
    it("takes a booking and prices it from the rate card", async () => {
      first = await book();
      const got = await a((s) => getBooking(s, first, { withMoney: true }));
      expect(got.number).toBe("RB2026-0001");
      expect(got.status).toBe("request");
      expect(got.lines).toMatchObject([{ assetName: "Chair", qty: 4, priceCents: 600, typed: false }]);
      expect(got.totalCents).toBe(600);
    });

    it("hides money from a reader without it", async () => {
      const got = await a((s) => getBooking(s, first, { withMoney: false }));
      expect(got.totalCents).toBeUndefined();
      expect(got.lines[0]!.priceCents).toBeUndefined();
    });

    it("refuses more than is free, and counts what is already booked", async () => {
      await refused(book({ lines: [{ assetId: chairs, qty: 7 }] }), "lines", /Only 6 of Chair are free/);
      second = await book({ lines: [{ assetId: chairs, qty: 6 }] });
      await refused(book({ lines: [{ assetId: chairs, qty: 1 }] }), "lines", /not free/);
    });

    it("leaves a booking out of its own check when it is changed", async () => {
      await a((s) =>
        saveBooking(
          s,
          { customerId: ann, siteId: "a-site", from: MON, to: MON + D, lines: [{ assetId: chairs, qty: 4 }], note: "Garden party" },
          PRICE,
          BY,
          first,
          NOW,
        ),
      );
      expect((await a((s) => getBooking(s, first, { withMoney: true }))).note).toBe("Garden party");
    });

    it("lets a cancelled booking free its items, and checks again when it is reopened", async () => {
      await a((s) => setBookingStatus(s, second, "cancelled", NOW));
      await book({ lines: [{ assetId: chairs, qty: 6 }] }); // takes the freed chairs
      await refused(
        a((s) => setBookingStatus(s, second, "request", NOW)),
        undefined,
        /Only 0|not free/,
      );
    });

    it("keeps the buffer after a rental", async () => {
      await a((s) =>
        saveBooking(
          s,
          { customerId: ann, siteId: "a-site", from: MON, to: MON + 5 * H, lines: [{ assetId: van, qty: 1 }] },
          PRICE,
          BY,
          undefined,
          NOW,
        ),
      );
      // The van has a buffer of 60 minutes: free again at 14:00 UTC, not at 13:00.
      await refused(book({ from: MON + 5 * H, to: MON + 6 * H, lines: [{ assetId: van, qty: 1 }] }), "lines");
      await book({ from: MON + 6 * H, to: MON + 7 * H, lines: [{ assetId: van, qty: 1 }] });
    });

    it("shows a booking in the is-it-free check", async () => {
      const list = await a((s) => checkAvailability(s, { from: MON + 2 * D, to: MON + 3 * D }));
      expect(list.find((x) => x.assetId === chairs)?.free).toBe(10);
      const busy = await a((s) => checkAvailability(s, { from: MON, to: MON + D }));
      expect(busy.find((x) => x.assetId === chairs)?.free).toBe(0);
    });

    it("lets a block and a booking both count", async () => {
      await a((s) => addBlock(s, van, { from: MON + 2 * D, to: MON + 3 * D, qty: 1 }, BY, NOW));
      await refused(book({ from: MON + 2 * D, to: MON + 2 * D + 2 * H, lines: [{ assetId: van, qty: 1 }] }), "lines");
    });

    it("lets only someone who may price type a price or a delivery fee", async () => {
      await refused(book({ from: MON + 9 * D, to: MON + 10 * D, lines: [{ assetId: chairs, qty: 1, priceCents: 1 }] }, NO_PRICE), "lines");
      await refused(book({ from: MON + 9 * D, to: MON + 10 * D, deliveryFeeCents: 500 }, NO_PRICE), "deliveryFeeCents");
      const id = await book({
        from: MON + 9 * D,
        to: MON + 10 * D,
        deliveryFeeCents: 500,
        delivery: "delivery",
        lines: [{ assetId: chairs, qty: 2, priceCents: 1000 }],
      });
      const got = await a((s) => getBooking(s, id, { withMoney: true }));
      expect(got.totalCents).toBe(1500);
      expect(got.lines[0]).toMatchObject({ priceCents: 1000, typed: true });
      // Changed by someone without the right: the typed price stays while the period and number do.
      await a((s) =>
        saveBooking(
          s,
          { customerId: ann, siteId: "a-site", from: MON + 9 * D, to: MON + 10 * D, lines: [{ assetId: chairs, qty: 2 }], note: "x" },
          NO_PRICE,
          BY,
          id,
          NOW,
        ),
      );
      expect((await a((s) => getBooking(s, id, { withMoney: true }))).totalCents).toBe(1500);
    });

    it("refuses an item with no rate for that length of time, and wrong input", async () => {
      const bare = await a((s) => saveAsset(s, { siteId: "a-site", name: "Ladder", kind: "single", quantity: 1 }, PRICE, undefined, NOW));
      await refused(book({ lines: [{ assetId: bare, qty: 1 }] }), "lines", /no rate/);
      await refused(book({ lines: [] }), "lines");
      await refused(
        book({
          lines: [
            { assetId: chairs, qty: 1 },
            { assetId: chairs, qty: 1 },
          ],
        }),
        "lines",
        /twice/,
      );
      await refused(book({ to: MON }), "to");
      await refused(book({ customerId: "nobody" }), "customerId");
      await refused(book({ siteId: "b-site" }), "siteId");
      await b((s) =>
        refused(
          saveBooking(
            s,
            { customerId: ann, siteId: "b-site", from: MON, to: MON + D, lines: [{ assetId: chairs, qty: 1 }] },
            PRICE,
            BY,
            undefined,
            NOW,
          ),
          "customerId",
        ),
      );
    });

    it("counts what is out and what is due today", async () => {
      const f = await a((s) => bookingFigures(s, MON + 2 * H));
      expect(f.bookings).toBeGreaterThan(0);
      expect(f.handoversToday).toBe(0);
      expect(f.overdue).toBe(0);
      await a((s) => setBookingStatus(s, first, "confirmed", NOW));
      const g = await a((s) => bookingFigures(s, MON + 2 * H));
      expect(g.handoversToday).toBe(1);
      // A request that was answered no longer waits for an answer.
      expect(g.requests).toBe(f.requests - 1);
    });

    it("removes only a cancelled booking, and blanks a customer who has bookings", async () => {
      await refused(
        a((s) => deleteBooking(s, first)),
        undefined,
        /Cancel/,
      );
      await a((s) => setBookingStatus(s, first, "cancelled", NOW));
      await a((s) => deleteBooking(s, first));
      expect(await a((s) => eraseCustomer(s, ann, NOW))).toBe("blanked");
      const gone = await a((s) => getCustomer(s, sealer, ann));
      expect(gone.email).toBeNull();
      expect(gone.name).toBe("Ann");
      const lone = await a((s) => saveCustomer(s, sealer, { name: "Bo" }, undefined, NOW));
      expect(await a((s) => eraseCustomer(s, lone, NOW))).toBe("deleted");
    });
  });
}
