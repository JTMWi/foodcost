import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { analyseBackup, applyBackup, decodeBackup, encodeBackup, gatherBackup, type Bundle } from "../src/index.ts";

/*
 * Guest loyalty travels as a part of its own and comes back under strict rules (ADR 0040): only into its own business, never over a
 * guest that has a row here (an erased guest stays erased), and a balance is the sum of the ledger that comes with the guest.
 */
const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
const other = sealerFromKey(Buffer.alloc(32, 9).toString("base64"));
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `b${++n}` });
const company = (id: string) => ({ id, name: `Business ${id}`, currency: "EUR", pricesIncludeTax: true });

for (const target of TARGETS) {
  describe(`guest loyalty in a backup on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const fileOf = async (c: string, parts: Parameters<typeof gatherBackup>[3] = null) =>
      encodeBackup(await withCompany(db, c, (s) => gatherBackup(s, company(c), Date.now(), parts)), "");
    const guest = (id: string, s = sealer, name: string | null = "Ann") => ({
      id,
      first_name: name === null ? null : s.seal(name, `loyalty_guests.first_name:${id}`),
      email: null,
      birth_date: null,
      joined_at: 1,
      last_activity_at: 2,
      closed_at: name === null ? 3 : null,
      closed_why: name === null ? ("erased" as const) : null,
    });

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      for (const c of ["a", "d"])
        await admin.kysely
          .insertInto("companies")
          .values({
            id: c,
            name: `Business ${c}`,
            slug: c,
            country: "BE",
            currency: "EUR",
            prices_include_tax: 1,
            enterprise_number: null,
            employer_number: null,
          })
          .execute();
      await withCompany(db, "a", async (s) => {
        await s
          .insertInto("loyalty_programs", {
            id: "a-p",
            earn_basis: "euro",
            points_per_unit: 1,
            items_scope: "all",
            stamps_on: 0,
            stamp_min_cents: 0,
            stamp_goal: 10,
            expire_months: 24,
            first_name_mode: "optional",
            email_mode: "off",
            birth_date_mode: "off",
            share_sites: 1,
            birthday_points: 0,
            confirm_from: 0,
            updated_at: 1,
          })
          .execute();
        await s
          .insertInto("loyalty_rewards", {
            id: "a-r1",
            name: "Coffee",
            kind: "percent",
            menu_item_id: null,
            percent: 100,
            cost: 10,
            unit: "points",
            active: 1,
            created_at: 1,
          })
          .execute();
        await s.insertInto("loyalty_guests", guest("a-g1")).execute();
        await s.insertInto("loyalty_guests", guest("a-g2", sealer, null)).execute();
        await s
          .insertInto("loyalty_cards", {
            id: "a-c1",
            guest_id: "a-g1",
            code: "FC1-AAAA-AAAA-AAAA",
            key_hash: "h",
            state: "live",
            created_at: 1,
            replaced_at: null,
          })
          .execute();
        await s
          .insertInto("loyalty_consents", {
            id: "a-k1",
            guest_id: "a-g1",
            purpose: "points",
            text_version: 1,
            given: 1,
            how: "page",
            at: 1,
          })
          .execute();
        for (const [id, kind, points, reward] of [
          ["a-l1", "earn", 50, null],
          ["a-l2", "redeem", -10, "a-r1"],
        ] as const)
          await s
            .insertInto("loyalty_ledger", {
              id,
              guest_id: "a-g1",
              kind,
              points,
              stamps: 0,
              sale_id: id === "a-l1" ? "s1" : null,
              site_id: null,
              day: null,
              reward_id: reward,
              staff_user_id: null,
              note: null,
              at: id === "a-l1" ? 2 : 3,
            })
            .execute();
      });
    });
    afterAll(async () => {
      await close?.();
    });

    const rows = async (c: string, t: "loyalty_guests" | "loyalty_ledger" | "loyalty_cards"): Promise<Record<string, unknown>[]> =>
      withCompany(
        db,
        c,
        async (s) => (await (s.selectFrom(t).selectAll() as unknown as { execute(): Promise<unknown[]> }).execute()) as never,
      );
    const balance = async (c: string, g: string) =>
      (await rows(c, "loyalty_ledger")).filter((r) => r.guest_id === g).reduce((sum, r) => sum + Number(r.points), 0);

    it("is a part of its own, in a full backup and in a file of that part only", async () => {
      const full = await decodeBackup(await fileOf("a"), []);
      expect(full.tables.loyalty_guests.map((r) => r.id)).toEqual(["a-g1", "a-g2"]);
      expect(full.tables.loyalty_ledger).toHaveLength(2);
      const only = await decodeBackup(await fileOf("a", ["loyalty"]), []);
      expect(only.meta.parts).toEqual(["loyalty"]);
      expect(only.tables.loyalty_guests).toHaveLength(2);
      for (const part of ["recipes", "inventory", "books", "menu"] as const) {
        const other = await decodeBackup(await fileOf("a", [part]), []);
        expect(other.tables.loyalty_guests).toEqual([]);
        expect(other.absent).toContain("loyalty_guests");
      }
      const a = await withCompany(db, "a", (s) => analyseBackup(s, full, sealer, { pricesIncludeTax: true }));
      expect(a).toMatchObject({ conflicts: [], onlyBackup: {}, onlyHere: {} });
    });

    it("never brings back a guest that has a row here, and an erased guest stays erased", async () => {
      const b = await decodeBackup(await fileOf("a"), []);
      // After the backup, the guest "a-g1" asked to be erased: the row stays, blank, and the file still holds the old details.
      await withCompany(db, "a", (s) =>
        s
          .updateTable("loyalty_guests")
          .set({ first_name: null, email: null, birth_date: null, closed_at: 5, closed_why: "erased" })
          .where("id", "=", "a-g1")
          .execute(),
      );
      await expect(withCompany(db, "a", (s) => applyBackup(s, ctx(), b, {}, sealer))).rejects.toThrow(/already here/);
      const g1 = (await rows("a", "loyalty_guests")).find((r) => r.id === "a-g1")!;
      expect(g1.first_name).toBeNull();
      expect(g1.closed_why).toBe("erased");
      expect(await balance("a", "a-g1")).toBe(40);
    });

    it("brings back a guest with no row here whole: details, card, log, and the balance as it was after spending", async () => {
      const b = await decodeBackup(await fileOf("a"), []);
      const t = b.tables;
      // A guest that this business lost (its rows are gone), added to the file with its own ids.
      t.loyalty_guests.push({ ...guest("a-g3", sealer, "Bea") });
      t.loyalty_guests.push({ ...guest("a-g4", other, "Cleo") });
      t.loyalty_cards.push({
        id: "a-c3",
        guest_id: "a-g3",
        code: "FC1-BBBB-BBBB-BBBB",
        key_hash: "h",
        state: "live",
        created_at: 1,
        replaced_at: null,
      });
      t.loyalty_consents.push({ id: "a-k3", guest_id: "a-g3", purpose: "points", text_version: 1, given: 1, how: "page", at: 1 });
      for (const [id, points, at] of [
        ["a-l3", 30, 2],
        ["a-l4", -10, 3],
      ] as const)
        t.loyalty_ledger.push({
          id,
          guest_id: "a-g3",
          kind: points > 0 ? "earn" : "redeem",
          points,
          stamps: 0,
          sale_id: points > 0 ? "s9" : null,
          site_id: null,
          day: null,
          reward_id: points > 0 ? null : "a-r1",
          staff_user_id: null,
          note: null,
          at,
        });
      const done = await withCompany(db, "a", (s) => applyBackup(s, ctx(), b, {}, sealer));
      expect(done.guests).toBe(2);
      expect(await balance("a", "a-g3")).toBe(20);
      const g3 = (await rows("a", "loyalty_guests")).find((r) => r.id === "a-g3")!;
      expect(sealer.open(String(g3.first_name), "loyalty_guests.first_name:a-g3")).toBe("Bea");
      // Sealed with another key: the guest and the points come back, the name does not.
      const g4 = (await rows("a", "loyalty_guests")).find((r) => r.id === "a-g4")!;
      expect(g4.first_name).toBeNull();
      expect(done.skipped.join(" ")).toMatch(/key cannot open/);
      expect((await rows("a", "loyalty_cards")).map((r) => r.id)).toContain("a-c3");
      // The already erased guest is still blank, and a second restore adds nothing.
      expect((await rows("a", "loyalty_guests")).find((r) => r.id === "a-g1")!.first_name).toBeNull();
      await expect(withCompany(db, "a", (s) => applyBackup(s, ctx(), b, {}, sealer))).rejects.toThrow(/already here/);
      expect((await rows("a", "loyalty_guests")).length).toBe(4);
    });

    it("does nothing in another business", async () => {
      const b: Bundle = await decodeBackup(await fileOf("a"), []);
      await withCompany(db, "d", (s) => applyBackup(s, ctx(), b, {}, sealer)).catch(() => undefined);
      expect((await rows("d", "loyalty_guests")).length).toBe(0);
    });
  });
}
