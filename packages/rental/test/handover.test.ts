import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError, sealerFromKey, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addDamage,
  addFile,
  checkAvailability,
  checklistFor,
  closeBooking,
  getDeposit,
  getFile,
  getHandover,
  handOut,
  listDamage,
  listFiles,
  markFixed,
  saveAsset,
  saveBooking,
  saveChecklist,
  saveCustomer,
  setBookingStatus,
  setDeposit,
  settleDeposit,
  sniffImage,
  takeBack,
  takeDeposit,
} from "../src/index.ts";
import { world } from "./setup.ts";

const H = 3_600_000;
const D = 24 * H;
const MON = Date.UTC(2026, 11, 21, 8);
const NOW = Date.UTC(2026, 11, 20, 10);
const BY = { userId: "u1" };
const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1, 2]);

for (const target of TARGETS) {
  describe(`rental hand-over on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const refused = async (p: Promise<unknown>, words?: RegExp) => {
      const err = await p.then(
        () => null,
        (e: unknown) => e,
      );
      expect(err, String(err)).toBeInstanceOf(InputError);
      if (words) expect((err as InputError).message).toMatch(words);
    };
    let drill = "";
    let ann = "";
    let booking = "";
    beforeAll(async () => {
      ({ db, close } = await world(target));
      drill = await a((s) =>
        saveAsset(
          s,
          { siteId: "a-site", name: "Drill", kind: "single", quantity: 1, category: "Tools", rates: [{ per: "day", priceCents: 1500 }] },
          { mayPrice: true },
          undefined,
          NOW,
        ),
      );
      ann = await a((s) => saveCustomer(s, sealer, { name: "Ann" }, undefined, NOW));
      booking = await a((s) =>
        saveBooking(
          s,
          { customerId: ann, siteId: "a-site", from: MON, to: MON + D, lines: [{ assetId: drill, qty: 1 }] },
          { mayPrice: true },
          BY,
          undefined,
          NOW,
        ),
      );
    }, 60_000);
    afterAll(async () => close());

    it("reads pictures from their bytes", () => {
      expect(sniffImage(PNG)).toBe("image/png");
      expect(sniffImage(new TextEncoder().encode("<svg>not a picture at all</svg>"))).toBeNull();
    });

    it("uses the built-in checks until the business makes its own", async () => {
      expect((await a((s) => checklistFor(s, "Tools"))).isDefault).toBe(true);
      await a((s) => saveChecklist(s, "Tools", ["Cord is whole", "Case is there"], NOW));
      const list = await a((s) => checklistFor(s, "Tools"));
      expect(list.items.map((i) => i.label)).toEqual(["Cord is whole", "Case is there"]);
      await refused(a((s) => saveChecklist(s, "Tools", [])));
    });

    it("records a deposit and settles it with a reason when part is kept", async () => {
      await refused(
        a((s) => takeDeposit(s, booking)),
        /no deposit/,
      );
      await a((s) => setDeposit(s, booking, 5000, NOW));
      await a((s) => takeDeposit(s, booking, NOW));
      expect((await a((s) => getDeposit(s, booking))).state).toBe("held");
      await refused(
        a((s) => setDeposit(s, booking, 100)),
        /already taken/,
      );
    });

    it("hands out only a confirmed booking, with a signature", async () => {
      await refused(
        a((s) => handOut(s, booking, { signedName: "Ann", lines: [] }, BY)),
        /confirmed/,
      );
      await a((s) => setBookingStatus(s, booking, "confirmed", NOW));
      const h = await a((s) => getHandover(s, booking));
      const line = h.out[0]!;
      expect(line.checks).toHaveLength(2);
      await refused(a((s) => handOut(s, booking, { signedName: " ", lines: [{ lineId: line.lineId, ok: [] }] }, BY)));
      await refused(
        a((s) => handOut(s, booking, { signedName: "Ann", lines: [] }, BY)),
        /Check Drill/,
      );
      await a((s) =>
        handOut(s, booking, { signedName: "Ann", lines: [{ lineId: line.lineId, ok: line.checks.map((c) => c.id) }] }, BY, MON),
      );
      const after = await a((s) => getHandover(s, booking));
      expect(after.out[0]!.done?.signedName).toBe("Ann");
      expect(after.out[0]!.done?.answers.every((x) => x.ok)).toBe(true);
    });

    it("still holds the item while it is out", async () => {
      const r = await a((s) => checkAvailability(s, { from: MON + H, to: MON + 2 * H }));
      expect(r.find((x) => x.assetId === drill)?.free).toBe(0);
    });

    let damage = "";
    it("takes it back, notes damage, and holds the item out until fixed", async () => {
      const h = await a((s) => getHandover(s, booking));
      const line = h.back[0]!;
      await a((s) =>
        takeBack(
          s,
          booking,
          { signedName: "Ann", lines: [{ lineId: line.lineId, ok: [line.checks[0]!.id], note: "Cord is cut" }] },
          BY,
          MON + D,
        ),
      );
      const back = await a((s) => getHandover(s, booking));
      expect(back.back[0]!.done?.answers.map((x) => x.ok)).toEqual([true, false]);
      damage = await a((s) =>
        addDamage(s, { assetId: drill, bookingId: booking, qty: 1, description: "Cord is cut", costCents: 1800, hold: true }, BY, MON + D),
      );
      const free = await a((s) => checkAvailability(s, { from: MON + 3 * D, to: MON + 4 * D }));
      expect(free.find((x) => x.assetId === drill)?.free).toBe(0);
      const open = await a((s) => listDamage(s, { open: true, withCost: false }));
      expect(open).toHaveLength(1);
      expect(open[0]!.held).toBe(true);
      expect("costCents" in open[0]!).toBe(false);
      expect((await a((s) => listDamage(s, { open: true, withCost: true })))[0]!.costCents).toBe(1800);
    });

    it("closes only after the deposit is settled", async () => {
      await refused(
        a((s) => closeBooking(s, booking, NOW)),
        /deposit/,
      );
      await refused(
        a((s) => settleDeposit(s, booking, { keptCents: 1800 })),
        /why/,
      );
      await refused(a((s) => settleDeposit(s, booking, { keptCents: 9999, note: "x" })));
      await a((s) => settleDeposit(s, booking, { keptCents: 1800, note: "Cord" }, NOW));
      await a((s) => closeBooking(s, booking, NOW));
      expect((await a((s) => getDeposit(s, booking))).keptCents).toBe(1800);
    });

    it("frees the item when the damage is fixed", async () => {
      await a((s) => markFixed(s, damage, NOW));
      expect(await a((s) => listDamage(s, { open: true, withCost: false }))).toHaveLength(0);
      const blocks = await a((s) => s.selectFrom("rental_blocks").select("id").where("asset_id", "=", drill).execute());
      expect(blocks).toHaveLength(0);
      const free = await a((s) => checkAvailability(s, { from: MON + 3 * D, to: MON + 4 * D }));
      expect(free.find((x) => x.assetId === drill)?.free).toBe(1);
    });

    it("keeps pictures by the bytes and refuses anything else", async () => {
      const id = await a((s) => addFile(s, { bookingId: booking, phase: "back", bytes: PNG }, BY, NOW));
      expect((await a((s) => getFile(s, id))).mime).toBe("image/png");
      expect(await a((s) => listFiles(s, booking))).toHaveLength(1);
      await refused(
        a((s) => addFile(s, { bookingId: booking, bytes: new TextEncoder().encode("hello hello hello hello") }, BY)),
        /PNG/,
      );
    });
  });
}
